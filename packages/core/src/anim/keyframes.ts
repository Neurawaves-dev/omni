/** Where t falls in a sorted list of keyframe times. */
export type Located = {
  /** Index of the keyframe at or before t (0 before the first). */
  from: number;
  /** Index of the next keyframe (equal to `from` outside the keyframe range). */
  to: number;
  /** Progress from `from` to `to`, in [0, 1). 0 outside the range. */
  u: number;
};

/**
 * Locate t in ascending keyframe times. Before the first keyframe the first
 * value holds; from the last keyframe on the last value holds. When two
 * keyframes share a time, the later one wins from that time on.
 */
export function locate(times: readonly number[], t: number): Located {
  const n = times.length;
  const first = times[0] ?? 0;
  if (n <= 1 || t < first) return { from: 0, to: 0, u: 0 };
  const last = times[n - 1] ?? 0;
  if (t >= last) return { from: n - 1, to: n - 1, u: 0 };
  let lo = 0;
  let hi = n - 1;
  // Invariant: times[lo] <= t < times[hi].
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if ((times[mid] ?? 0) <= t) lo = mid;
    else hi = mid;
  }
  const a = times[lo] ?? 0;
  const b = times[hi] ?? 0;
  return { from: lo, to: hi, u: (t - a) / (b - a) };
}

/** Stable sort of indices by time; equal times keep authoring order. */
export function sortedOrder(times: readonly number[]): number[] {
  return times.map((_, i) => i).sort((i, j) => (times[i] ?? 0) - (times[j] ?? 0) || i - j);
}
