/**
 * Stereo convolution with no latency, by uniformly partitioned overlap-save
 * in two levels. Level 1 convolves each 128-sample block with the first 2048
 * samples of the impulse response in 128-sample partitions. Level 2
 * convolves whole 2048-sample chunks with the rest: when a chunk of input is
 * complete, its contribution to the next 2048 output samples is computed at
 * once, since that part of the response starts a chunk late anyway. Frames
 * of silent input and all-zero response partitions are skipped, which does
 * not change the result. The left and right channels share each FFT as the
 * real and imaginary parts.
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
  /** Whether each history slot's input frame was all zeros (its spectrum is then zero and skipped). */
  readonly #silent: boolean[];
  /** Whether each response partition is all zeros (a pre-delay), so its products are skipped. */
  readonly #zeroFilter: boolean[] = [];
  #head = 0;
  readonly #re: Float64Array;
  readonly #im: Float64Array;
  readonly #acc: Pair;
  /** The previous input block, for overlap-save. */
  readonly #prevL: Float64Array;
  readonly #prevR: Float64Array;
  #prevSilent = true;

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
    this.#silent = [];
    for (let p = 0; p < partitions; p++) {
      this.#re.fill(0);
      this.#im.fill(0);
      const from = start + p * block;
      let zero = true;
      for (let i = 0; i < block; i++) {
        const l = (irL[from + i] ?? 0) as number;
        const r = (irR[from + i] ?? 0) as number;
        this.#re[i] = l;
        this.#im[i] = r;
        if (l !== 0 || r !== 0) zero = false;
      }
      const pair = makePair(this.#bins);
      splitInto(this.#fft, this.#re, this.#im, pair);
      this.#filters.push(pair);
      this.#history.push(makePair(this.#bins));
      this.#silent.push(true);
      this.#zeroFilter.push(zero);
    }
  }

  get partitions(): number {
    return this.#filters.length;
  }

  /**
   * Feed one input block (length `block`) and write the convolution output
   * for that block's time span into outL and outR (overwriting). Frames of
   * zeros have zero spectra, so they are skipped; the result is the same.
   */
  run(inL: ArrayLike<number>, inR: ArrayLike<number>, outL: Float64Array, outR: Float64Array): void {
    const block = this.#block;
    const re = this.#re;
    const im = this.#im;
    let silent = this.#prevSilent;
    let current = true;
    for (let i = 0; i < block; i++) {
      re[i] = this.#prevL[i] as number;
      im[i] = this.#prevR[i] as number;
      const l = inL[i] as number;
      const r = inR[i] as number;
      re[block + i] = l;
      im[block + i] = r;
      this.#prevL[i] = l;
      this.#prevR[i] = r;
      if (l !== 0 || r !== 0) current = false;
    }
    silent = silent && current;
    this.#prevSilent = current;
    const count = this.#filters.length;
    this.#head = this.#head === 0 ? count - 1 : this.#head - 1;
    this.#silent[this.#head] = silent;
    if (!silent) splitInto(this.#fft, re, im, this.#history[this.#head] as Pair);
    const acc = this.#acc;
    const bins = this.#bins;
    let any = false;
    for (let p = 0; p < count; p++) {
      const slot = (this.#head + p) % count;
      if (this.#silent[slot] || this.#zeroFilter[p]) continue;
      if (!any) {
        acc.lr.fill(0);
        acc.li.fill(0);
        acc.rr.fill(0);
        acc.ri.fill(0);
        any = true;
      }
      const x = this.#history[slot] as Pair;
      const h = this.#filters[p] as Pair;
      const xlr = x.lr;
      const xli = x.li;
      const xrr = x.rr;
      const xri = x.ri;
      const hlr = h.lr;
      const hli = h.li;
      const hrr = h.rr;
      const hri = h.ri;
      const alr = acc.lr;
      const ali = acc.li;
      const arr = acc.rr;
      const ari = acc.ri;
      for (let k = 0; k < bins; k++) {
        const xr = xlr[k] as number;
        const xi = xli[k] as number;
        const hr = hlr[k] as number;
        const hi = hli[k] as number;
        alr[k] = (alr[k] as number) + xr * hr - xi * hi;
        ali[k] = (ali[k] as number) + xr * hi + xi * hr;
        const yr = xrr[k] as number;
        const yi = xri[k] as number;
        const gr = hrr[k] as number;
        const gi = hri[k] as number;
        arr[k] = (arr[k] as number) + yr * gr - yi * gi;
        ari[k] = (ari[k] as number) + yr * gi + yi * gr;
      }
    }
    if (!any) {
      outL.fill(0, 0, block);
      outR.fill(0, 0, block);
      return;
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

/** A level that convolves whole chunks, for a part of the response that starts at least one chunk late. */
type ChunkLevel = {
  level: Level;
  size: number;
  chunkL: Float64Array;
  chunkR: Float64Array;
  tailL: Float64Array;
  tailR: Float64Array;
  nextL: Float64Array;
  nextR: Float64Array;
  filled: number;
};

/**
 * Chunk levels after level 1. One level of 2048-sample partitions covers
 * the rest of the response: its work lands in one render quantum out of 16,
 * which keeps the slowest quantum well inside an AudioWorklet's 2.67 ms
 * (an extra 8192-sample level halves the multiply-adds of long tails but
 * puts about 2.4 ms into one quantum out of 64).
 */
const LEVELS = [{ start: B2, block: B2, end: Number.POSITIVE_INFINITY }];

export class Convolver {
  /** Impulse response length in samples. */
  readonly length: number;
  readonly #level1: Level;
  readonly #chunks: ChunkLevel[] = [];
  readonly #o1L = new Float64Array(B1);
  readonly #o1R = new Float64Array(B1);

  constructor(irL: Float32Array, irR: Float32Array) {
    this.length = Math.max(irL.length, irR.length);
    this.#level1 = new Level(irL, irR, 0, B1, P1);
    for (const spec of LEVELS) {
      const end = Math.min(spec.end, this.length);
      if (end <= spec.start) break;
      const size = spec.block;
      this.#chunks.push({
        level: new Level(irL, irR, spec.start, size, Math.ceil((end - spec.start) / size)),
        size,
        chunkL: new Float64Array(size),
        chunkR: new Float64Array(size),
        tailL: new Float64Array(size),
        tailR: new Float64Array(size),
        nextL: new Float64Array(size),
        nextR: new Float64Array(size),
        filled: 0,
      });
    }
  }

  /** Convolve one 128-sample block; outL and outR receive the wet signal. */
  process(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array): void {
    this.#level1.run(inL, inR, this.#o1L, this.#o1R);
    for (let i = 0; i < B1; i++) {
      outL[i] = this.#o1L[i] as number;
      outR[i] = this.#o1R[i] as number;
    }
    for (const c of this.#chunks) {
      const offset = c.filled;
      const tl = c.tailL;
      const tr = c.tailR;
      for (let i = 0; i < B1; i++) {
        outL[i] = (outL[i] as number) + (tl[offset + i] as number);
        outR[i] = (outR[i] as number) + (tr[offset + i] as number);
      }
      c.chunkL.set(inL, offset);
      c.chunkR.set(inR, offset);
      c.filled = offset + B1;
      if (c.filled === c.size) {
        c.filled = 0;
        c.level.run(c.chunkL, c.chunkR, c.nextL, c.nextR);
        c.tailL = c.nextL;
        c.tailR = c.nextR;
        c.nextL = tl;
        c.nextR = tr;
      }
    }
  }
}
