/**
 * Stereo convolution with no latency, by uniformly partitioned overlap-save
 * in two levels. Level 1 convolves each 128-sample block with the first 2048
 * samples of the impulse response in 128-sample partitions. Level 2 handles
 * the rest in 2048-sample partitions: when a 2048-sample chunk of input is
 * complete, its contribution to the next 2048 output samples is computed at
 * once, since that part of the response starts 2048 samples late anyway.
 * The left and right channels share each FFT as the real and imaginary parts.
 */
import { BLOCK } from '../constants.ts';
import { Fft } from './fft.ts';

const B1 = BLOCK;
const P1 = 16;
const B2 = B1 * P1;

/** Half spectra (bins 0..n/2) of the left and right channels, split from one complex FFT of l + i r. */
type Pair = { lr: Float64Array; li: Float64Array; rr: Float64Array; ri: Float64Array };

function makePair(bins: number): Pair {
  return {
    lr: new Float64Array(bins),
    li: new Float64Array(bins),
    rr: new Float64Array(bins),
    ri: new Float64Array(bins),
  };
}

/** FFT of l + i r (each `n` samples, already placed in re and im), split into the two channels' half spectra. */
function splitInto(fft: Fft, re: Float64Array, im: Float64Array, out: Pair): void {
  fft.forward(re, im);
  const n = fft.size;
  const half = n >>> 1;
  for (let k = 0; k <= half; k++) {
    const j = k === 0 ? 0 : n - k;
    const zr = re[k] as number;
    const zi = im[k] as number;
    const cr = re[j] as number;
    const ci = -(im[j] as number);
    // L = (Z[k] + conj(Z[n-k])) / 2 ; R = (Z[k] - conj(Z[n-k])) / (2i)
    out.lr[k] = (zr + cr) / 2;
    out.li[k] = (zi + ci) / 2;
    out.rr[k] = (zi - ci) / 2;
    out.ri[k] = -(zr - cr) / 2;
  }
}

/** One level of uniformly partitioned convolution. */
class Level {
  readonly #fft: Fft;
  readonly #size: number;
  readonly #block: number;
  readonly #bins: number;
  readonly #filters: Pair[];
  readonly #history: Pair[];
  #head = 0;
  readonly #re: Float64Array;
  readonly #im: Float64Array;
  readonly #acc: Pair;
  /** The previous input block, for overlap-save. */
  readonly #prevL: Float64Array;
  readonly #prevR: Float64Array;

  constructor(irL: Float32Array, irR: Float32Array, start: number, block: number, partitions: number) {
    this.#block = block;
    this.#size = 2 * block;
    this.#fft = Fft.of(this.#size);
    this.#bins = block + 1;
    this.#re = new Float64Array(this.#size);
    this.#im = new Float64Array(this.#size);
    this.#acc = makePair(this.#bins);
    this.#prevL = new Float64Array(block);
    this.#prevR = new Float64Array(block);
    this.#filters = [];
    this.#history = [];
    for (let p = 0; p < partitions; p++) {
      this.#re.fill(0);
      this.#im.fill(0);
      const from = start + p * block;
      for (let i = 0; i < block; i++) {
        this.#re[i] = (irL[from + i] ?? 0) as number;
        this.#im[i] = (irR[from + i] ?? 0) as number;
      }
      const pair = makePair(this.#bins);
      splitInto(this.#fft, this.#re, this.#im, pair);
      this.#filters.push(pair);
      this.#history.push(makePair(this.#bins));
    }
  }

  get partitions(): number {
    return this.#filters.length;
  }

  /**
   * Feed one input block (length `block`) and write the convolution output
   * for that block's time span into outL and outR (overwriting).
   */
  run(inL: ArrayLike<number>, inR: ArrayLike<number>, outL: Float64Array, outR: Float64Array): void {
    const block = this.#block;
    const re = this.#re;
    const im = this.#im;
    for (let i = 0; i < block; i++) {
      re[i] = this.#prevL[i] as number;
      im[i] = this.#prevR[i] as number;
      const l = inL[i] as number;
      const r = inR[i] as number;
      re[block + i] = l;
      im[block + i] = r;
      this.#prevL[i] = l;
      this.#prevR[i] = r;
    }
    const count = this.#filters.length;
    this.#head = this.#head === 0 ? count - 1 : this.#head - 1;
    splitInto(this.#fft, re, im, this.#history[this.#head] as Pair);
    const acc = this.#acc;
    const bins = this.#bins;
    acc.lr.fill(0);
    acc.li.fill(0);
    acc.rr.fill(0);
    acc.ri.fill(0);
    for (let p = 0; p < count; p++) {
      const x = this.#history[(this.#head + p) % count] as Pair;
      const h = this.#filters[p] as Pair;
      for (let k = 0; k < bins; k++) {
        const xr = x.lr[k] as number;
        const xi = x.li[k] as number;
        const hr = h.lr[k] as number;
        const hi = h.li[k] as number;
        acc.lr[k] = (acc.lr[k] as number) + xr * hr - xi * hi;
        acc.li[k] = (acc.li[k] as number) + xr * hi + xi * hr;
        const yr = x.rr[k] as number;
        const yi = x.ri[k] as number;
        const gr = h.rr[k] as number;
        const gi = h.ri[k] as number;
        acc.rr[k] = (acc.rr[k] as number) + yr * gr - yi * gi;
        acc.ri[k] = (acc.ri[k] as number) + yr * gi + yi * gr;
      }
    }
    // Rebuild the full spectrum of yL + i yR from the two half spectra.
    const n = this.#size;
    for (let k = 0; k < bins; k++) {
      re[k] = (acc.lr[k] as number) - (acc.ri[k] as number);
      im[k] = (acc.li[k] as number) + (acc.rr[k] as number);
    }
    for (let k = bins; k < n; k++) {
      const j = n - k;
      // conj(YL[j]) + i conj(YR[j])
      re[k] = (acc.lr[j] as number) + (acc.ri[j] as number);
      im[k] = -(acc.li[j] as number) + (acc.rr[j] as number);
    }
    this.#fft.inverse(re, im);
    for (let i = 0; i < block; i++) {
      outL[i] = re[block + i] as number;
      outR[i] = im[block + i] as number;
    }
  }
}

export class Convolver {
  /** Impulse response length in samples. */
  readonly length: number;
  readonly #level1: Level;
  readonly #level2: Level | undefined;
  readonly #o1L = new Float64Array(B1);
  readonly #o1R = new Float64Array(B1);
  readonly #chunkL = new Float64Array(B2);
  readonly #chunkR = new Float64Array(B2);
  #tailL = new Float64Array(B2);
  #tailR = new Float64Array(B2);
  #nextL = new Float64Array(B2);
  #nextR = new Float64Array(B2);
  #filled = 0;

  constructor(irL: Float32Array, irR: Float32Array) {
    this.length = Math.max(irL.length, irR.length);
    this.#level1 = new Level(irL, irR, 0, B1, P1);
    const rest = this.length - B2;
    this.#level2 = rest > 0 ? new Level(irL, irR, B2, B2, Math.ceil(rest / B2)) : undefined;
  }

  /** Convolve one 128-sample block; outL and outR receive the wet signal. */
  process(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array): void {
    this.#level1.run(inL, inR, this.#o1L, this.#o1R);
    const offset = this.#filled;
    for (let i = 0; i < B1; i++) {
      outL[i] = (this.#o1L[i] as number) + (this.#tailL[offset + i] as number);
      outR[i] = (this.#o1R[i] as number) + (this.#tailR[offset + i] as number);
    }
    if (this.#level2 === undefined) return;
    this.#chunkL.set(inL, offset);
    this.#chunkR.set(inR, offset);
    this.#filled = offset + B1;
    if (this.#filled === B2) {
      this.#filled = 0;
      this.#level2.run(this.#chunkL, this.#chunkR, this.#nextL, this.#nextR);
      const l = this.#tailL;
      const r = this.#tailR;
      this.#tailL = this.#nextL;
      this.#tailR = this.#nextR;
      this.#nextL = l;
      this.#nextR = r;
    }
  }
}
