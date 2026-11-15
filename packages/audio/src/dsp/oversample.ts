/**
 * 4x oversampling for true-peak measurement and limiting (ITU-R BS.1770-4,
 * Annex 2). The interpolator is a polyphase windowed sinc: 4 phases of 32
 * taps, cut off at the input Nyquist frequency, with a Kaiser window
 * (beta 9). That is the filter ffmpeg's ebur128 filter gets from
 * libswresample's defaults when it upsamples 48 kHz to 192 kHz, so both
 * meters read the same true peaks. Phase 0 is the input sample itself.
 */
import { besselI0 } from './fft.ts';

export const OVERSAMPLE = 4;
export const OVERSAMPLE_TAPS = 32;
/** Index of the tap that lines up with the current sample. */
const CENTER = (OVERSAMPLE_TAPS - 1) >> 1; // 15
const KAISER_BETA = 9;

/** Interpolation filters for phases 1..3 (positions +1/4, +2/4, +3/4 of a sample). */
function buildPhases(): Float64Array[] {
  const norm = besselI0(KAISER_BETA);
  const phases: Float64Array[] = [];
  for (let ph = 1; ph < OVERSAMPLE; ph++) {
    const taps = new Float64Array(OVERSAMPLE_TAPS);
    for (let i = 0; i < OVERSAMPLE_TAPS; i++) {
      const offset = i - CENTER - ph / OVERSAMPLE;
      const x = Math.PI * offset;
      const sinc = x === 0 ? 1 : Math.sin(x) / x;
      const w = (2 * offset) / OVERSAMPLE_TAPS;
      taps[i] = (sinc * besselI0(KAISER_BETA * Math.sqrt(Math.max(1 - w * w, 0)))) / norm;
    }
    phases.push(taps);
  }
  return phases;
}

/** The interpolation taps of phases 1, 2 and 3. Tap i multiplies input sample c - 15 + i for position c + phase/4. */
export const OVERSAMPLE_PHASES: readonly Float64Array[] = buildPhases();

const P1 = OVERSAMPLE_PHASES[0] as Float64Array;
const P2 = OVERSAMPLE_PHASES[1] as Float64Array;
const P3 = OVERSAMPLE_PHASES[2] as Float64Array;

/**
 * The largest sum of absolute taps over the phases: no interpolated value
 * can exceed this times the largest absolute sample in its window. Windows
 * whose bound stays under what matters are skipped, which never changes a
 * result.
 */
export const OVERSAMPLE_GAIN_BOUND = Math.max(
  1,
  ...OVERSAMPLE_PHASES.map((taps) => taps.reduce((s, v) => s + Math.abs(v), 0)),
);

/**
 * The largest absolute value of one channel after 4x oversampling, treating
 * the signal as silent before its start and after its end.
 */
export function channelTruePeak(x: Float32Array): number {
  const n = x.length;
  const padded = new Float64Array(n + 2 * OVERSAMPLE_TAPS);
  padded.set(x, OVERSAMPLE_TAPS);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.abs(x[i] as number);
    if (v > peak) peak = v;
  }
  // Largest |sample| in each 32-sample window, by blocks: a window's bound is at most its two blocks' maximum.
  const blocks = Math.ceil(padded.length / OVERSAMPLE_TAPS);
  const blockMax = new Float64Array(blocks + 1);
  for (let i = 0; i < padded.length; i++) {
    const b = Math.floor(i / OVERSAMPLE_TAPS);
    const v = Math.abs(padded[i] as number);
    if (v > (blockMax[b] as number)) blockMax[b] = v;
  }
  // Positions c + k/4 for every c whose interpolation window touches the signal.
  for (let c = -CENTER - 1; c < n + CENTER; c++) {
    const base = c - CENTER + OVERSAMPLE_TAPS; // index in padded of tap 0
    const b = Math.floor(base / OVERSAMPLE_TAPS);
    const bound = Math.max(blockMax[b] as number, blockMax[b + 1] as number) * OVERSAMPLE_GAIN_BOUND;
    if (bound <= peak) continue;
    let s1 = 0;
    let s2 = 0;
    let s3 = 0;
    for (let i = 0; i < OVERSAMPLE_TAPS; i++) {
      const v = padded[base + i] as number;
      s1 += (P1[i] as number) * v;
      s2 += (P2[i] as number) * v;
      s3 += (P3[i] as number) * v;
    }
    const m = Math.max(Math.abs(s1), Math.abs(s2), Math.abs(s3));
    if (m > peak) peak = m;
  }
  return peak;
}

/** True peak of every channel, linear (1 = 0 dBTP). */
export function truePeaks(channels: readonly Float32Array[]): number[] {
  return channels.map(channelTruePeak);
}

/**
 * Streaming peak detector for the limiter: after pushing sample m, `peak`
 * holds the largest magnitude over positions c, c + 1/4, c + 2/4 and c + 3/4
 * for c = m - 16, across both channels. The latency is DETECTOR_LATENCY samples.
 */
export const DETECTOR_LATENCY = OVERSAMPLE_TAPS - CENTER - 1; // 16

export class StereoPeakDetector {
  readonly #l = new Float64Array(OVERSAMPLE_TAPS * 2);
  readonly #r = new Float64Array(OVERSAMPLE_TAPS * 2);
  /** max(|l|, |r|) of each sample in the window, and the running maximum with its age. */
  readonly #mag = new Float64Array(OVERSAMPLE_TAPS);
  #max = 0;
  #maxAge = 0;
  #pos = 0;

  reset(): void {
    this.#l.fill(0);
    this.#r.fill(0);
    this.#mag.fill(0);
    this.#max = 0;
    this.#maxAge = 0;
    this.#pos = 0;
  }

  /**
   * Like `push`, but when no interpolated value in the window can exceed
   * `limit`, skips the interpolation and returns a value <= limit (the center
   * sample's magnitude). Callers that only compare against `limit` get the
   * same answer either way.
   */
  pushBounded(l: number, r: number, limit: number): number {
    const m = Math.max(Math.abs(l), Math.abs(r));
    const slot = this.#pos;
    this.#mag[slot] = m;
    if (m >= this.#max) {
      this.#max = m;
      this.#maxAge = 0;
    } else if (++this.#maxAge >= OVERSAMPLE_TAPS) {
      let best = 0;
      let age = 0;
      for (let k = 0; k < OVERSAMPLE_TAPS; k++) {
        // Age of slot k: how many pushes ago it was written (0 for the newest).
        const a = (slot - k + OVERSAMPLE_TAPS) % OVERSAMPLE_TAPS;
        const v = this.#mag[k] as number;
        if (v > best || (v === best && a < age)) {
          best = v;
          age = a;
        }
      }
      this.#max = best;
      this.#maxAge = age;
    }
    if (this.#max * OVERSAMPLE_GAIN_BOUND <= limit) {
      this.#write(l, r);
      const start = this.#pos;
      return Math.max(Math.abs(this.#l[start + CENTER] as number), Math.abs(this.#r[start + CENTER] as number));
    }
    return this.push(l, r);
  }

  #write(l: number, r: number): void {
    const pos = this.#pos;
    this.#l[pos] = l;
    this.#l[pos + OVERSAMPLE_TAPS] = l;
    this.#r[pos] = r;
    this.#r[pos + OVERSAMPLE_TAPS] = r;
    this.#pos = pos + 1 === OVERSAMPLE_TAPS ? 0 : pos + 1;
  }

  /** Push one stereo sample and return the peak for the sample DETECTOR_LATENCY samples earlier. */
  push(l: number, r: number): number {
    // A doubled ring buffer: each sample is written twice, so a window is always contiguous.
    this.#write(l, r);
    const lb = this.#l;
    const rb = this.#r;
    // The oldest sample in the window sits at the next write position.
    const start = this.#pos;
    let l1 = 0;
    let l2 = 0;
    let l3 = 0;
    let r1 = 0;
    let r2 = 0;
    let r3 = 0;
    for (let i = 0; i < OVERSAMPLE_TAPS; i++) {
      const a = lb[start + i] as number;
      const b = rb[start + i] as number;
      const p1 = P1[i] as number;
      const p2 = P2[i] as number;
      const p3 = P3[i] as number;
      l1 += p1 * a;
      l2 += p2 * a;
      l3 += p3 * a;
      r1 += p1 * b;
      r2 += p2 * b;
      r3 += p3 * b;
    }
    const centerL = lb[start + CENTER] as number;
    const centerR = rb[start + CENTER] as number;
    return Math.max(
      Math.abs(centerL),
      Math.abs(centerR),
      Math.abs(l1),
      Math.abs(l2),
      Math.abs(l3),
      Math.abs(r1),
      Math.abs(r2),
      Math.abs(r3),
    );
  }
}
