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
  // Positions c + k/4 for every c whose interpolation window touches the signal.
  for (let c = -CENTER - 1; c < n + CENTER; c++) {
    const base = c - CENTER + OVERSAMPLE_TAPS; // index in padded of tap 0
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
  #pos = 0;

  reset(): void {
    this.#l.fill(0);
    this.#r.fill(0);
    this.#pos = 0;
  }

  /** Push one stereo sample and return the peak for the sample DETECTOR_LATENCY samples earlier. */
  push(l: number, r: number): number {
    // A doubled ring buffer: each sample is written twice, so a window is always contiguous.
    const pos = this.#pos;
    const lb = this.#l;
    const rb = this.#r;
    lb[pos] = l;
    lb[pos + OVERSAMPLE_TAPS] = l;
    rb[pos] = r;
    rb[pos + OVERSAMPLE_TAPS] = r;
    this.#pos = pos + 1 === OVERSAMPLE_TAPS ? 0 : pos + 1;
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
