/**
 * An in-place radix-2 complex FFT on split real and imaginary Float64Arrays.
 * Twiddles and the bit-reversal table are computed once per size. Fixed
 * operation order keeps results identical run to run.
 */

const cache = new Map<number, Fft>();

export class Fft {
  readonly size: number;
  readonly #rev: Uint32Array;
  readonly #cos: Float64Array;
  readonly #sin: Float64Array;

  constructor(size: number) {
    if (!Number.isInteger(size) || size < 2 || (size & (size - 1)) !== 0) {
      throw new RangeError(`FFT size must be a power of two >= 2, got ${size}.`);
    }
    this.size = size;
    const bits = Math.round(Math.log2(size));
    this.#rev = new Uint32Array(size);
    for (let i = 0; i < size; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >>> b) & 1) << (bits - 1 - b);
      this.#rev[i] = r >>> 0;
    }
    const half = size >>> 1;
    this.#cos = new Float64Array(half);
    this.#sin = new Float64Array(half);
    for (let i = 0; i < half; i++) {
      const angle = (-2 * Math.PI * i) / size;
      this.#cos[i] = Math.cos(angle);
      this.#sin[i] = Math.sin(angle);
    }
  }

  /** A shared instance for a size. */
  static of(size: number): Fft {
    let fft = cache.get(size);
    if (fft === undefined) {
      fft = new Fft(size);
      cache.set(size, fft);
    }
    return fft;
  }

  /** Forward transform in place: X[k] = sum x[n] e^(-2 pi i k n / N). */
  forward(re: Float64Array, im: Float64Array): void {
    this.#transform(re, im);
  }

  /** Inverse transform in place, scaled by 1/N. */
  inverse(re: Float64Array, im: Float64Array): void {
    // Swapping real and imaginary parts turns the forward transform into the inverse.
    this.#transform(im, re);
    const scale = 1 / this.size;
    for (let i = 0; i < this.size; i++) {
      re[i] = (re[i] as number) * scale;
      im[i] = (im[i] as number) * scale;
    }
  }

  #transform(re: Float64Array, im: Float64Array): void {
    const n = this.size;
    const rev = this.#rev;
    for (let i = 0; i < n; i++) {
      const j = rev[i] as number;
      if (j > i) {
        const tr = re[i] as number;
        re[i] = re[j] as number;
        re[j] = tr;
        const ti = im[i] as number;
        im[i] = im[j] as number;
        im[j] = ti;
      }
    }
    // The first two stages have twiddles of 1 and -i, so they need no multiplications.
    for (let a = 0; a + 1 < n; a += 2) {
      const br = re[a + 1] as number;
      const bi = im[a + 1] as number;
      const ar = re[a] as number;
      const ai = im[a] as number;
      re[a + 1] = ar - br;
      im[a + 1] = ai - bi;
      re[a] = ar + br;
      im[a] = ai + bi;
    }
    if (n >= 4) {
      for (let a = 0; a < n; a += 4) {
        const r0 = re[a] as number;
        const i0 = im[a] as number;
        const r1 = re[a + 1] as number;
        const i1 = im[a + 1] as number;
        const r2 = re[a + 2] as number;
        const i2 = im[a + 2] as number;
        // (r3 + i i3) * -i = i3 - i r3
        const r3 = im[a + 3] as number;
        const i3 = -(re[a + 3] as number);
        re[a] = r0 + r2;
        im[a] = i0 + i2;
        re[a + 2] = r0 - r2;
        im[a + 2] = i0 - i2;
        re[a + 1] = r1 + r3;
        im[a + 1] = i1 + i3;
        re[a + 3] = r1 - r3;
        im[a + 3] = i1 - i3;
      }
    }
    const cos = this.#cos;
    const sin = this.#sin;
    for (let len = 8; len <= n; len <<= 1) {
      const half = len >>> 1;
      const step = n / len;
      for (let start = 0; start < n; start += len) {
        for (let k = 0, t = 0; k < half; k++, t += step) {
          const wr = cos[t] as number;
          const wi = sin[t] as number;
          const a = start + k;
          const b = a + half;
          const br = re[b] as number;
          const bi = im[b] as number;
          const xr = br * wr - bi * wi;
          const xi = br * wi + bi * wr;
          const ar = re[a] as number;
          const ai = im[a] as number;
          re[b] = ar - xr;
          im[b] = ai - xi;
          re[a] = ar + xr;
          im[a] = ai + xi;
        }
      }
    }
  }
}

/** The periodic Hann window of a length (for STFT frames). */
export function hann(length: number): Float64Array {
  const w = new Float64Array(length);
  for (let i = 0; i < length; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / length);
  return w;
}

/** The modified Bessel function of the first kind, order 0 (for Kaiser windows). */
export function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  const q = (x * x) / 4;
  for (let k = 1; k < 64; k++) {
    term *= q / (k * k);
    sum += term;
    if (term < sum * 1e-17) break;
  }
  return sum;
}
