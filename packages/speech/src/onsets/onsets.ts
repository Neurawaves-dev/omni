/**
 * An onset clock: where speech starts again after a silence, and where it
 * stops before one, found from the decoded audio alone: pure PCM in, times
 * out, with no provider, Node module or clock, so it runs in a browser. It
 * knows nothing of a provider's word timings or of a transcription, so it is
 * a third clock for cue error (T7b) and the audio that `narrate` can snap
 * word starts to (snap.ts, T7c). It only sees words that follow (onsets) or
 * precede (offsets) a silence of at least `minGap`; a word inside running
 * speech has no edge it can find.
 *
 * Method: a level envelope (mean square over `window`, every millisecond, in
 * dB). The loudest frames set the reference (`peakDb`, the 98th percentile)
 * and frames under `peakDb - edgeDb` are quiet. Runs of sound separated by
 * quiet dips shorter than `bridge` (a stop closure) are one region; regions
 * that never reach speech level (`peakDb - speechDb`: clicks, breaths) are
 * dropped; regions closer than `minGap` merge. Each region's first and last
 * samples at the edge level are an onset and an offset.
 */

export type EdgeOptions = {
  /** Silence needed before an onset or after an offset, in seconds. Default 0.1. */
  minGap?: number;
  /** Below this many dB under the peak a frame is quiet. Default 35. */
  edgeDb?: number;
  /** Speech level, in dB under the peak, that a region must reach. Default 20. */
  speechDb?: number;
  /** Quiet dips shorter than this stay inside a region, in seconds. Default 0.05. */
  bridge?: number;
  /** Envelope window in seconds. Default 0.005. */
  window?: number;
};

export type SpeechEdges = {
  /** Seconds where speech starts after a silence (the first at the start of the audio). */
  onsets: number[];
  /** Seconds where speech stops before a silence (the last at the end of the audio). */
  offsets: number[];
  peakDb: number;
};

const HOP_SECONDS = 0.001;

function percentile(values: Float64Array, q: number): number {
  const sorted = Float64Array.from(values).sort();
  if (sorted.length === 0) return Number.NEGATIVE_INFINITY;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))] as number;
}

/** Speech onsets after silences and offsets before them, in seconds. */
export function speechEdges(samples: Float32Array, sampleRate: number, options: EdgeOptions = {}): SpeechEdges {
  const minGap = Math.round((options.minGap ?? 0.1) / HOP_SECONDS);
  const bridge = Math.round((options.bridge ?? 0.05) / HOP_SECONDS);
  const hop = Math.max(1, Math.round(sampleRate * HOP_SECONDS));
  const half = Math.max(1, Math.round(((options.window ?? 0.005) * sampleRate) / 2));
  const frames = Math.floor(samples.length / hop);
  const prefix = new Float64Array(samples.length + 1);
  for (let i = 0; i < samples.length; i++) prefix[i + 1] = (prefix[i] as number) + (samples[i] as number) ** 2;
  const db = new Float64Array(frames);
  for (let k = 0; k < frames; k++) {
    const a = Math.max(0, k * hop - half);
    const b = Math.min(samples.length, k * hop + half);
    db[k] = 10 * Math.log10(((prefix[b] as number) - (prefix[a] as number)) / Math.max(1, b - a) + 1e-20);
  }
  const peakDb = percentile(db, 0.98);
  const edge = peakDb - (options.edgeDb ?? 35);
  const speech = peakDb - (options.speechDb ?? 20);

  // Runs of sound, with short quiet dips bridged.
  type Region = { from: number; to: number; loud: boolean };
  let regions: Region[] = [];
  for (let k = 0; k < frames; k++) {
    if ((db[k] as number) < edge) continue;
    const last = regions[regions.length - 1];
    if (last !== undefined && k - last.to <= bridge) last.to = k + 1;
    else regions.push({ from: k, to: k + 1, loud: false });
    const r = regions[regions.length - 1] as Region;
    if ((db[k] as number) >= speech) r.loud = true;
  }
  regions = regions.filter((r) => r.loud);
  const merged: Region[] = [];
  for (const r of regions) {
    const last = merged[merged.length - 1];
    if (last !== undefined && r.from - last.to < minGap) last.to = r.to;
    else merged.push({ ...r });
  }

  const amplitude = 10 ** (edge / 20);
  const onsets: number[] = [];
  const offsets: number[] = [];
  for (const r of merged) {
    let at = Math.max(0, r.from * hop - half);
    const hi = Math.min(samples.length, r.from * hop + half + hop);
    while (at < hi && Math.abs(samples[at] as number) < amplitude) at++;
    onsets.push(at / sampleRate);
    let end = Math.min(samples.length, (r.to - 1) * hop + half) - 1;
    const lo = Math.max(0, (r.to - 1) * hop - half - hop);
    while (end > lo && Math.abs(samples[end] as number) < amplitude) end--;
    offsets.push((end + 1) / sampleRate);
  }
  return { onsets, offsets, peakDb };
}

/**
 * Pair expected times (word starts after a pause, in order) with edges (in
 * order), one to one and keeping order, minimizing the total distance; a
 * pair more than `within` apart is never made, and leaving an expected time
 * or an edge unpaired costs `skip`. Returns the paired edge per expected
 * time, or null.
 */
export function pairEdges(
  expected: readonly number[],
  edges: readonly number[],
  options: { within?: number; skip?: number } = {},
): (number | null)[] {
  const within = options.within ?? 0.8;
  const skip = options.skip ?? 0.4;
  const n = expected.length;
  const m = edges.length;
  const cost = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const move = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      if (i === 0 && j === 0) continue;
      let best = Number.POSITIVE_INFINITY;
      let how = 0;
      if (i > 0 && j > 0) {
        const d = Math.abs((expected[i - 1] as number) - (edges[j - 1] as number));
        if (d <= within && (cost[i - 1]?.[j - 1] as number) + d < best) {
          best = (cost[i - 1]?.[j - 1] as number) + d;
          how = 1;
        }
      }
      if (i > 0 && (cost[i - 1]?.[j] as number) + skip < best) {
        best = (cost[i - 1]?.[j] as number) + skip;
        how = 2;
      }
      if (j > 0 && (cost[i]?.[j - 1] as number) + skip < best) {
        best = (cost[i]?.[j - 1] as number) + skip;
        how = 3;
      }
      (cost[i] as Float64Array)[j] = best;
      (move[i] as Uint8Array)[j] = how;
    }
  }
  const out: (number | null)[] = expected.map(() => null);
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const how = move[i]?.[j];
    if (how === 1) {
      out[i - 1] = edges[j - 1] as number;
      i--;
      j--;
    } else if (how === 2) i--;
    else j--;
  }
  return out;
}
