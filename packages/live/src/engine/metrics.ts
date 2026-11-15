/** Per-turn numbers: percentiles and the metrics record (R15.6). */
import type { CueStats } from './types.ts';

/** The p-th percentile (0..100) by nearest rank, or null for no values. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((Math.min(100, Math.max(0, p)) / 100) * sorted.length);
  return sorted[Math.max(0, rank - 1)] as number;
}

/** Cue statistics from fire errors in seconds. */
export function cueStats(errors: readonly number[], dropped: number, cancelled: number): CueStats {
  const ms = errors.map((e) => Math.round(e * 1e6) / 1e3);
  return {
    fired: errors.length,
    dropped,
    cancelled,
    errorsMs: ms,
    p50Ms: percentile(ms, 50),
    p95Ms: percentile(ms, 95),
    maxMs: ms.length === 0 ? null : Math.max(...ms),
  };
}
