/**
 * A lookahead true-peak limiter. Peaks are detected on the 4x oversampled
 * signal (the same interpolator as the meter). The required gain at each
 * sample is held over the interpolator's whole support, released slowly,
 * and smoothed by two box filters whose inputs are running minimums, so the
 * applied gain is never above the gain any peak needs anywhere in that
 * peak's interpolation window. Where the gain still moves inside a window
 * (next to a deeper peak, or while releasing), the interpolated output can
 * land a little off the target; a second, identical stage trims that. The
 * output is the input delayed by `latency` samples times the gains.
 * Processing is per sample, so block sizes never change the result.
 */
import { SAMPLE_RATE } from '../constants.ts';
import { DETECTOR_LATENCY, OVERSAMPLE_TAPS, StereoPeakDetector } from './oversample.ts';

/** Samples in each smoothing stage: the attack takes 2 * (SMOOTH - 1) samples, about 1.3 ms. */
export const SMOOTH = 32;
/** Half-width of the hold window: a peak's gain covers every sample its interpolation reads. */
const HOLD = OVERSAMPLE_TAPS / 2;

export type LimiterOptions = {
  /** dBTP. Default -1. */
  ceiling?: number;
  /** Seconds for the gain to recover. Default 0.1. */
  release?: number;
};

/**
 * Running minimum over the last `size` values (a monotonic queue, amortized
 * O(1) per push). Values are gains <= 1. Exported for tests only.
 */
export class SlidingMin {
  readonly #size: number;
  readonly #mask: number;
  readonly #values: Float64Array;
  readonly #stamps: Float64Array;
  #head = 0;
  #count = 0;
  #now = 0;

  constructor(size: number) {
    this.#size = size;
    // A power-of-two capacity, so ring indices wrap with a mask. A push appends
    // before the oldest value leaves, so the queue briefly holds size + 1 values:
    // while the input rises for a whole window (a release), nothing is dropped
    // from the back, and a capacity of exactly `size` would overwrite the front.
    let capacity = 1;
    while (capacity < size + 1) capacity <<= 1;
    this.#mask = capacity - 1;
    this.#values = new Float64Array(capacity);
    this.#stamps = new Float64Array(capacity);
  }

  /** Push a value and return the minimum of the last `size` values (the window starts full of 1s). */
  push(value: number): number {
    const mask = this.#mask;
    const values = this.#values;
    const stamps = this.#stamps;
    const now = this.#now++;
    let head = this.#head;
    let count = this.#count;
    // Drop values at the back that the new one makes irrelevant.
    while (count > 0 && (values[(head + count - 1) & mask] as number) >= value) count--;
    const at = (head + count) & mask;
    values[at] = value;
    stamps[at] = now;
    count++;
    // Drop the front once it leaves the window.
    const oldest = now - this.#size;
    while ((stamps[head] as number) <= oldest) {
      head = (head + 1) & mask;
      count--;
    }
    this.#head = head;
    this.#count = count;
    // Gains never exceed 1, so the window's initial 1s never undercut what it holds.
    return values[head] as number;
  }

  reset(): void {
    this.#head = 0;
    this.#count = 0;
    this.#now = 0;
  }
}

/** Running mean of the last `size` values, re-summed exactly once per lap so rounding never builds up. Exported for tests only. */
export class SlidingMean {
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

/** One limiting stage: detect, hold, release, smooth, apply to the delayed input. */
class Stage {
  static readonly latency = DETECTOR_LATENCY + HOLD + 2 * (SMOOTH - 1);
  readonly #limit: number;
  readonly #release: number;
  readonly #detector = new StereoPeakDetector();
  readonly #hold = new SlidingMin(2 * HOLD + 1);
  readonly #min1 = new SlidingMin(SMOOTH);
  readonly #mean1 = new SlidingMean(SMOOTH);
  readonly #min2 = new SlidingMin(SMOOTH);
  readonly #mean2 = new SlidingMean(SMOOTH);
  readonly #delayL = new DelayLine(Stage.latency);
  readonly #delayR = new DelayLine(Stage.latency);
  #released = 1;
  minGain = 1;
  /** Output of the last step. */
  l = 0;
  r = 0;

  constructor(limit: number, release: number) {
    this.#limit = limit;
    this.#release = release;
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

  step(xl: number, xr: number): void {
    const limit = this.#limit;
    // Gain the peak around the sample DETECTOR_LATENCY back needs (skipped when it cannot reach the limit).
    const peak = this.#detector.pushBounded(xl, xr, limit);
    // Hold: the lowest requirement among peaks whose interpolation window covers this sample.
    const hold = this.#hold.push(peak > limit ? limit / peak : 1);
    // Release: rise back towards 1 no faster than the release time, never above the hold.
    const rising = this.#released + (1 - this.#released) * this.#release;
    this.#released = Math.min(hold, rising);
    // Two stages of running minimum then box average: smooth, and never above what was required.
    const gain = this.#mean2.push(this.#min2.push(this.#mean1.push(this.#min1.push(this.#released))));
    if (gain < this.minGain) this.minGain = gain;
    this.l = this.#delayL.push(xl) * gain;
    this.r = this.#delayR.push(xr) * gain;
  }
}

/** Where the first stage aims, in dB under the ceiling. */
export const LIMITER_MARGIN_DB = 0.02;
/** Where the second stage aims: it only trims what the first stage's moving gain let through. */
const FINE_MARGIN_DB = 0.002;

/**
 * Two stages in series. The first does the limiting, aiming 0.02 dB under
 * the ceiling. Its gain never exceeds what a peak needs anywhere in that
 * peak's interpolation window, but where it moves inside a window the
 * interpolated output can land slightly above its aim (at most 0.0065 dB in
 * 20,000 adversarial cases with 1 ms releases, T6b). The second stage
 * measures the first stage's output the same way and removes any residual
 * that crosses its own aim, 0.002 dB under the ceiling. Its gain only moves
 * by the size of that residual, so its own error is a tiny fraction of it:
 * fed residuals up to 1 dB over the ceiling, its output stayed 0.0017 dB
 * under. When the first stage lands under 0.002 dB below the ceiling, the
 * second stage's gain is exactly 1 and it passes the samples through.
 */
export class TruePeakLimiter {
  /** Samples between an input sample and its output (about 3.9 ms). */
  static readonly latency = 2 * Stage.latency;
  readonly ceiling: number;
  readonly #coarse: Stage;
  readonly #fine: Stage;

  constructor(options: LimiterOptions = {}) {
    this.ceiling = options.ceiling ?? -1;
    const release = 1 - Math.exp(-1 / (Math.max(options.release ?? 0.1, 0.001) * SAMPLE_RATE));
    this.#coarse = new Stage(10 ** ((this.ceiling - LIMITER_MARGIN_DB) / 20), release);
    this.#fine = new Stage(10 ** ((this.ceiling - FINE_MARGIN_DB) / 20), release);
  }

  /** Lowest gain applied so far (1 = never limited). */
  get minGain(): number {
    return this.#coarse.minGain * this.#fine.minGain;
  }

  reset(): void {
    this.#coarse.reset();
    this.#fine.reset();
  }

  /** Limit `length` samples of l and r in place (the output is delayed by `latency`). */
  process(l: Float32Array, r: Float32Array, length: number): void {
    const coarse = this.#coarse;
    const fine = this.#fine;
    for (let i = 0; i < length; i++) {
      coarse.step(l[i] as number, r[i] as number);
      fine.step(coarse.l, coarse.r);
      l[i] = fine.l;
      r[i] = fine.r;
    }
  }
}
