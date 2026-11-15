/**
 * A lookahead true-peak limiter. Peaks are detected on the 4x oversampled
 * signal (the same interpolator as the meter). The required gain at each
 * sample is held over the interpolator's whole support, released slowly,
 * and smoothed by two box filters whose inputs are running minimums, so the
 * applied gain is never above the gain any peak needs, and it is flat across
 * every peak's interpolation window. The output is the input delayed by
 * `latency` samples times that gain. Processing is per sample, so block
 * sizes never change the result.
 */
import { SAMPLE_RATE } from '../constants.ts';
import { DETECTOR_LATENCY, OVERSAMPLE_TAPS, StereoPeakDetector } from './oversample.ts';

/** Samples in each smoothing stage: the attack takes 2 * (SMOOTH - 1) samples, about 1.3 ms. */
const SMOOTH = 32;
/** Half-width of the hold window: a peak's gain covers every sample its interpolation reads. */
const HOLD = OVERSAMPLE_TAPS / 2;
/** The limiter aims this many dB under the ceiling, to absorb interpolation error where the gain moves. */
export const LIMITER_MARGIN_DB = 0.02;

export type LimiterOptions = {
  /** dBTP. Default -1. */
  ceiling?: number;
  /** Seconds for the gain to recover. Default 0.1. */
  release?: number;
};

/** Running minimum over the last `size` values (a monotonic queue, amortized O(1) per push). Values are gains <= 1. */
class SlidingMin {
  readonly #size: number;
  readonly #values: Float64Array;
  readonly #stamps: Float64Array;
  #head = 0;
  #count = 0;
  #now = 0;

  constructor(size: number) {
    this.#size = size;
    this.#values = new Float64Array(size);
    this.#stamps = new Float64Array(size);
  }

  /** Push a value and return the minimum of the last `size` values (the window starts full of 1s). */
  push(value: number): number {
    const size = this.#size;
    const values = this.#values;
    const stamps = this.#stamps;
    const now = this.#now++;
    // Drop values at the back that the new one makes irrelevant.
    while (this.#count > 0) {
      const back = (this.#head + this.#count - 1) % size;
      if ((values[back] as number) < value) break;
      this.#count--;
    }
    const at = (this.#head + this.#count) % size;
    values[at] = value;
    stamps[at] = now;
    this.#count++;
    // Drop the front once it leaves the window.
    while ((stamps[this.#head] as number) <= now - size) {
      this.#head = (this.#head + 1) % size;
      this.#count--;
    }
    // Gains never exceed 1, so the window's initial 1s never undercut what it holds.
    return values[this.#head] as number;
  }

  reset(): void {
    this.#head = 0;
    this.#count = 0;
    this.#now = 0;
  }
}

/** Running mean of the last `size` values, re-summed exactly once per lap so rounding never builds up. */
class SlidingMean {
  readonly #values: Float64Array;
  #pos = 0;
  #sum: number;

  constructor(size: number) {
    this.#values = new Float64Array(size).fill(1);
    this.#sum = size;
  }

  push(value: number): number {
    const values = this.#values;
    const pos = this.#pos;
    this.#sum += value - (values[pos] as number);
    values[pos] = value;
    this.#pos = pos + 1 === values.length ? 0 : pos + 1;
    if (this.#pos === 0) {
      let s = 0;
      for (let i = 0; i < values.length; i++) s += values[i] as number;
      this.#sum = s;
    }
    return this.#sum / values.length;
  }

  reset(): void {
    this.#values.fill(1);
    this.#pos = 0;
    this.#sum = this.#values.length;
  }
}

/** A delay line of a fixed length. */
class DelayLine {
  readonly #values: Float64Array;
  #pos = 0;

  constructor(length: number) {
    this.#values = new Float64Array(length);
  }

  /** Push a value and return the one pushed `length` steps ago. */
  push(value: number): number {
    const values = this.#values;
    const pos = this.#pos;
    const out = values[pos] as number;
    values[pos] = value;
    this.#pos = pos + 1 === values.length ? 0 : pos + 1;
    return out;
  }

  reset(): void {
    this.#values.fill(0);
    this.#pos = 0;
  }
}

export class TruePeakLimiter {
  /** Samples between an input sample and its output. */
  static readonly latency = DETECTOR_LATENCY + HOLD + 2 * (SMOOTH - 1);
  readonly ceiling: number;
  readonly #limit: number;
  readonly #release: number;
  readonly #detector = new StereoPeakDetector();
  readonly #hold = new SlidingMin(2 * HOLD + 1);
  readonly #min1 = new SlidingMin(SMOOTH);
  readonly #mean1 = new SlidingMean(SMOOTH);
  readonly #min2 = new SlidingMin(SMOOTH);
  readonly #mean2 = new SlidingMean(SMOOTH);
  readonly #delayL = new DelayLine(TruePeakLimiter.latency);
  readonly #delayR = new DelayLine(TruePeakLimiter.latency);
  #released = 1;
  /** Lowest gain applied so far (1 = never limited). */
  minGain = 1;

  constructor(options: LimiterOptions = {}) {
    this.ceiling = options.ceiling ?? -1;
    this.#limit = 10 ** ((this.ceiling - LIMITER_MARGIN_DB) / 20);
    const release = Math.max(options.release ?? 0.1, 0.001);
    this.#release = 1 - Math.exp(-1 / (release * SAMPLE_RATE));
  }

  reset(): void {
    this.#detector.reset();
    this.#hold.reset();
    this.#min1.reset();
    this.#mean1.reset();
    this.#min2.reset();
    this.#mean2.reset();
    this.#delayL.reset();
    this.#delayR.reset();
    this.#released = 1;
    this.minGain = 1;
  }

  /** Limit `length` samples of l and r in place (the output is delayed by `latency`). */
  process(l: Float32Array, r: Float32Array, length: number): void {
    const limit = this.#limit;
    const release = this.#release;
    for (let i = 0; i < length; i++) {
      const xl = l[i] as number;
      const xr = r[i] as number;
      // Gain the peak around the sample DETECTOR_LATENCY back needs.
      const peak = this.#detector.push(xl, xr);
      // Hold: the lowest requirement among peaks whose interpolation window covers this sample.
      const hold = this.#hold.push(peak > limit ? limit / peak : 1);
      // Release: rise back towards 1 no faster than the release time, never above the hold.
      const rising = this.#released + (1 - this.#released) * release;
      this.#released = Math.min(hold, rising);
      // Two stages of running minimum then box average: smooth, and never above what was required.
      const gain = this.#mean2.push(this.#min2.push(this.#mean1.push(this.#min1.push(this.#released))));
      if (gain < this.minGain) this.minGain = gain;
      l[i] = this.#delayL.push(xl) * gain;
      r[i] = this.#delayR.push(xr) * gain;
    }
  }
}
