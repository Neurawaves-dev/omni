/**
 * Cue resolution (R14.2): each cue and marker gets a time from the words
 * around it. Without `@end` it fires at the start of the next word (at the
 * end of the audio when no word follows); with `@end` at the end of the
 * previous word (at 0 when none precedes). An offset is added. Times are then
 * clamped into [0, duration] and made non-decreasing in script order, so cues
 * fire in order (P3) inside the audio (P4). A `~` span lasts until the next
 * cue or marker, or the end of the audio. Browser-safe.
 */
import type { CueEdge } from '../script/ast.ts';
import type { PlanTimed } from '../script/plan.ts';

export type WordTime = { start: number; end: number };

export type ResolvedTimed = {
  kind: 'cue' | 'mark';
  /** Anchor id: `cue-<n>` or the marker name. */
  id: string;
  /** Position among cues (or among markers). */
  index: number;
  /** Position among cues and markers together, in script order. */
  order: number;
  /** For cues the verb; for markers "mark". */
  verb: string;
  /** For cues the arguments (the first is the target); for markers [name]. */
  args: string[];
  edge: CueEdge;
  offset: number;
  span: boolean;
  /** The word the time comes from, or -1. */
  word: number;
  /** Seconds from the start of the audio. */
  start: number;
  /** End of the span, or of the target word for a start-edge cue; equal to start otherwise. */
  end: number;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Resolve a plan's cues and markers against word times (seconds from the start of the audio). */
export function resolveTimed(
  timed: readonly PlanTimed[],
  words: readonly WordTime[],
  duration: number,
): ResolvedTimed[] {
  const total = Math.max(0, Number.isFinite(duration) ? duration : 0);
  const out: ResolvedTimed[] = [];
  let last = 0;
  for (const t of timed) {
    const node = t.node;
    const edge = node.edge;
    const word = edge === 'end' ? t.prev : t.next;
    const target = word >= 0 ? words[word] : undefined;
    const base = target === undefined ? (edge === 'end' ? 0 : total) : edge === 'end' ? target.end : target.start;
    const start = Math.max(clamp(base + node.offset, 0, total), last);
    // A start-edge cue ends with its word; an @end cue is a moment.
    const wordEnd = target !== undefined && edge === 'start' ? clamp(target.end + node.offset, 0, total) : start;
    out.push({
      kind: t.kind,
      id: t.id,
      index: t.index,
      order: t.order,
      verb: node.type === 'cue' ? node.verb : 'mark',
      args: node.type === 'cue' ? [...node.args] : [node.name],
      edge,
      offset: node.offset,
      span: node.span,
      word,
      start,
      end: Math.max(wordEnd, start),
    });
    last = start;
  }
  // Spans run to the next cue or marker, or to the end of the audio.
  for (let i = 0; i < out.length; i++) {
    const r = out[i] as ResolvedTimed;
    if (r.span) r.end = Math.max(r.start, i + 1 < out.length ? (out[i + 1] as ResolvedTimed).start : total);
  }
  return out;
}

/**
 * The cues that fire in [from, to): every cue fires in exactly one of a run
 * of back-to-back intervals, in script order (P3). The first interval should
 * start at or before 0, so cues at time 0 fire.
 */
export function firedBetween<T extends { start: number }>(cues: readonly T[], from: number, to: number): T[] {
  return cues.filter((c) => c.start >= from && c.start < to);
}
