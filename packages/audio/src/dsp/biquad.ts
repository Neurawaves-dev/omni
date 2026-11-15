/**
 * Biquad filters from the RBJ Audio EQ Cookbook, run in transposed direct
 * form II with float64 state. One instance filters both stereo channels.
 */
import { flush, SAMPLE_RATE } from '../constants.ts';

export const BIQUAD_TYPES = ['lowpass', 'highpass', 'bandpass', 'notch', 'peaking', 'lowshelf', 'highshelf'] as const;
export type BiquadType = (typeof BIQUAD_TYPES)[number];

/** Normalized coefficients: y = b0 x + b1 x1 + b2 x2 - a1 y1 - a2 y2. */
export type BiquadCoefficients = { b0: number; b1: number; b2: number; a1: number; a2: number };

/** Lowest and highest cutoff the filters accept, in Hz (higher values are clamped just below Nyquist). */
export const MIN_FREQUENCY = 10;
export const MAX_FREQUENCY = SAMPLE_RATE * 0.49;

/** The default Q of a filter type: Butterworth for low and high pass and shelves, 1 otherwise. */
export function defaultQ(type: BiquadType): number {
  return type === 'lowpass' || type === 'highpass' || type === 'lowshelf' || type === 'highshelf' ? Math.SQRT1_2 : 1;
}

/** RBJ cookbook coefficients. `gainDb` matters for peaking and shelf filters. */
export function biquadCoefficients(
  type: BiquadType,
  frequency: number,
  q: number,
  gainDb = 0,
  sampleRate = SAMPLE_RATE,
): BiquadCoefficients {
  const f = Math.min(Math.max(frequency, MIN_FREQUENCY), sampleRate * 0.49);
  const Q = Math.min(Math.max(q, 0.025), 100);
  const w0 = (2 * Math.PI * f) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * Q);
  const A = 10 ** (gainDb / 40);
  let b0: number;
  let b1: number;
  let b2: number;
  let a0: number;
  let a1: number;
  let a2: number;
  switch (type) {
    case 'lowpass':
      b0 = (1 - cos) / 2;
      b1 = 1 - cos;
      b2 = b0;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
      break;
    case 'highpass':
      b0 = (1 + cos) / 2;
      b1 = -(1 + cos);
      b2 = b0;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
      break;
    case 'bandpass':
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
      break;
    case 'notch':
      b0 = 1;
      b1 = -2 * cos;
      b2 = 1;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
      break;
    case 'peaking':
      b0 = 1 + alpha * A;
      b1 = -2 * cos;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cos;
      a2 = 1 - alpha / A;
      break;
    case 'lowshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cos + s);
      b1 = 2 * A * (A - 1 - (A + 1) * cos);
      b2 = A * (A + 1 - (A - 1) * cos - s);
      a0 = A + 1 + (A - 1) * cos + s;
      a1 = -2 * (A - 1 + (A + 1) * cos);
      a2 = A + 1 + (A - 1) * cos - s;
      break;
    }
    case 'highshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cos + s);
      b1 = -2 * A * (A - 1 + (A + 1) * cos);
      b2 = A * (A + 1 + (A - 1) * cos - s);
      a0 = A + 1 - (A - 1) * cos + s;
      a1 = 2 * (A - 1 - (A + 1) * cos);
      a2 = A + 1 - (A - 1) * cos - s;
      break;
    }
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** |H(e^jw)| of a biquad at a frequency in Hz. */
export function biquadMagnitude(c: BiquadCoefficients, frequency: number, sampleRate = SAMPLE_RATE): number {
  const w = (2 * Math.PI * frequency) / sampleRate;
  const cos1 = Math.cos(w);
  const sin1 = Math.sin(w);
  const cos2 = Math.cos(2 * w);
  const sin2 = Math.sin(2 * w);
  const nr = c.b0 + c.b1 * cos1 + c.b2 * cos2;
  const ni = -(c.b1 * sin1 + c.b2 * sin2);
  const dr = 1 + c.a1 * cos1 + c.a2 * cos2;
  const di = -(c.a1 * sin1 + c.a2 * sin2);
  return Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di));
}

/** A stereo biquad section. Set coefficients with `set`, then filter blocks in place. */
export class Biquad {
  c: BiquadCoefficients = { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0 };
  #l1 = 0;
  #l2 = 0;
  #r1 = 0;
  #r2 = 0;

  set(c: BiquadCoefficients): void {
    this.c = c;
  }

  /** True when the filter's memory is empty, so silent input gives silent output. */
  get quiet(): boolean {
    return this.#l1 === 0 && this.#l2 === 0 && this.#r1 === 0 && this.#r2 === 0;
  }

  reset(): void {
    this.#l1 = 0;
    this.#l2 = 0;
    this.#r1 = 0;
    this.#r2 = 0;
  }

  /** Filter `length` samples of l and r in place. */
  process(l: Float32Array, r: Float32Array, length: number): void {
    const { b0, b1, b2, a1, a2 } = this.c;
    let l1 = this.#l1;
    let l2 = this.#l2;
    let r1 = this.#r1;
    let r2 = this.#r2;
    for (let i = 0; i < length; i++) {
      const xl = l[i] as number;
      const yl = b0 * xl + l1;
      l1 = b1 * xl - a1 * yl + l2;
      l2 = b2 * xl - a2 * yl;
      l[i] = yl;
      const xr = r[i] as number;
      const yr = b0 * xr + r1;
      r1 = b1 * xr - a1 * yr + r2;
      r2 = b2 * xr - a2 * yr;
      r[i] = yr;
    }
    this.#l1 = flush(l1);
    this.#l2 = flush(l2);
    this.#r1 = flush(r1);
    this.#r2 = flush(r2);
  }
}

/** A mono biquad over a Float64Array (used by the loudness meter and analysis). */
export class MonoBiquad {
  readonly c: BiquadCoefficients;
  #z1 = 0;
  #z2 = 0;

  constructor(c: BiquadCoefficients) {
    this.c = c;
  }

  reset(): void {
    this.#z1 = 0;
    this.#z2 = 0;
  }

  step(x: number): number {
    const { b0, b1, b2, a1, a2 } = this.c;
    const y = b0 * x + this.#z1;
    this.#z1 = b1 * x - a1 * y + this.#z2;
    this.#z2 = b2 * x - a2 * y;
    return y;
  }
}
