/**
 * Render measurements (R3.3): time per frame and peak memory. This is
 * orchestration code, outside frame evaluation and drawing, so it may read
 * the clock.
 */
import { memoryUsage, resourceUsage } from 'node:process';

export type Timing = { mean: number; p50: number; p95: number; max: number };

/** Summary of per-frame times in milliseconds. */
export function summarize(samples: readonly number[]): Timing {
  if (samples.length === 0) return { mean: 0, p50: 0, p95: 0, max: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const pick = (q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] as number;
  const mean = sorted.reduce((s, v) => s + v, 0) / sorted.length;
  return { mean, p50: pick(0.5), p95: pick(0.95), max: sorted[sorted.length - 1] as number };
}

/** Samples this process's resident memory (all threads) every `intervalMs`, and on demand. */
export class RssSampler {
  #peak = 0;
  readonly #timer: ReturnType<typeof setInterval>;

  constructor(intervalMs = 100) {
    this.sample();
    this.#timer = setInterval(() => this.sample(), intervalMs);
    this.#timer.unref();
  }

  sample(): void {
    const rss = memoryUsage.rss();
    if (rss > this.#peak) this.#peak = rss;
  }

  /** Stop sampling; returns the peak in bytes (at least the process's lifetime peak is never less than this). */
  stop(): number {
    clearInterval(this.#timer);
    this.sample();
    return this.#peak;
  }
}

/** The process's lifetime peak resident memory, in bytes. */
export function processMaxRss(): number {
  return resourceUsage().maxRSS * 1024;
}

/** Milliseconds from a monotonic clock. */
export function now(): number {
  return performance.now();
}
