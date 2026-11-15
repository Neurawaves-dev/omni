/**
 * Finding word spans in audio by energy, for the fake provider's
 * transcription: 5 ms frames, a threshold 35 dB under the loudest frame, and
 * the N - 1 widest silences as word boundaries when N words are expected.
 * Pure and deterministic.
 */

export type Span = { start: number; end: number };

const FRAME_SECONDS = 0.005;

/** Spans of sound, in seconds. */
export function soundSpans(samples: Float32Array, rate: number): Span[] {
  const hop = Math.max(1, Math.round(FRAME_SECONDS * rate));
  const frames = Math.ceil(samples.length / hop);
  const db = new Float64Array(frames);
  let peak = -Infinity;
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    const end = Math.min(samples.length, (f + 1) * hop);
    for (let i = f * hop; i < end; i++) sum += (samples[i] as number) ** 2;
    const v = 10 * Math.log10(sum / Math.max(1, end - f * hop) + 1e-12);
    db[f] = v;
    if (v > peak) peak = v;
  }
  const threshold = Math.max(peak - 35, -70);
  const spans: Span[] = [];
  let open = -1;
  for (let f = 0; f <= frames; f++) {
    const on = f < frames && (db[f] as number) > threshold;
    if (on && open < 0) open = f;
    if (!on && open >= 0) {
      spans.push({ start: (open * hop) / rate, end: Math.min(samples.length, f * hop) / rate });
      open = -1;
    }
  }
  return spans;
}

/** Group sound spans into exactly `count` words: merge across the narrowest gaps, or split the longest spans. */
export function groupSpans(spans: readonly Span[], count: number): Span[] {
  if (count <= 0) return [];
  if (spans.length === 0) return Array.from({ length: count }, () => ({ start: 0, end: 0 }));
  let groups = spans.map((s) => ({ ...s }));
  if (groups.length > count) {
    // Keep the count - 1 widest gaps as boundaries (ties: the earlier gap).
    const gaps = groups.slice(1).map((g, i) => ({ i, width: g.start - (groups[i] as Span).end }));
    gaps.sort((a, b) => b.width - a.width || a.i - b.i);
    const cuts = new Set(gaps.slice(0, count - 1).map((g) => g.i));
    const merged: Span[] = [];
    let current = { ...(groups[0] as Span) };
    for (let i = 1; i < groups.length; i++) {
      const next = groups[i] as Span;
      if (cuts.has(i - 1)) {
        merged.push(current);
        current = { ...next };
      } else current.end = next.end;
    }
    merged.push(current);
    groups = merged;
  }
  while (groups.length < count) {
    // Split the longest span in two (only when the audio has fewer sounds than words).
    let longest = 0;
    groups.forEach((g, i) => {
      if (g.end - g.start > (groups[longest] as Span).end - (groups[longest] as Span).start) longest = i;
    });
    const g = groups[longest] as Span;
    const mid = (g.start + g.end) / 2;
    groups.splice(longest, 1, { start: g.start, end: mid }, { start: mid, end: g.end });
  }
  return groups;
}
