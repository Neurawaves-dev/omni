/**
 * Beats as core anchors of kind "beat". An anchor's `ref` names what it
 * points at: "12" is the beat with index 12 (from 0), "onset:3" the onset
 * with index 3. `beatAnchors` declares anchors with their times;
 * `beatResolver` fills in declared beat anchors through core's resolveAnchors.
 */
import type { Anchor, AnchorResolver } from '@omni/core';
import { audioError } from '../errors.ts';
import type { BeatAnalysis } from './analyze.ts';

export type BeatAnchorOptions = {
  /** Anchor ids are `${prefix}-${index}`. Default "beat". */
  prefix?: string;
  /** Only every n-th beat (for example 4 for one anchor per bar of 4/4). Default 1. */
  every?: number;
  /** Seconds added to every beat time (the music's start in the composition). Default 0. */
  offset?: number;
};

/** Anchors for the detected beats: { "beat-0": { kind: "beat", ref: "0", time }, ... }. */
export function beatAnchors(
  analysis: Pick<BeatAnalysis, 'beats'>,
  options: BeatAnchorOptions = {},
): Record<string, Anchor> {
  const prefix = options.prefix ?? 'beat';
  const every = Math.max(1, Math.floor(options.every ?? 1));
  const offset = options.offset ?? 0;
  const out: Record<string, Anchor> = {};
  analysis.beats.forEach((time, i) => {
    if (i % every !== 0) return;
    const id = `${prefix}-${i}`;
    out[id] = { id, kind: 'beat', ref: String(i), time: time + offset };
  });
  return out;
}

/** Where a beat anchor's ref points: a beat or an onset, by index. */
export function parseBeatRef(ref: string): { list: 'beats' | 'onsets'; index: number } | undefined {
  const m = /^(?:(beat|onset):)?(\d+)$/.exec(ref.trim());
  if (m === null) return undefined;
  return { list: m[1] === 'onset' ? 'onsets' : 'beats', index: Number(m[2]) };
}

/**
 * A resolver for anchors of kind "beat", from a beat analysis. Use it with
 * core: resolveAnchors(ir, { beat: beatResolver(analysis) }). Refs that are
 * not a beat or onset index, or that point past the detected ones, throw
 * OMNI_AUDIO_BAD_ANALYSIS.
 */
export function beatResolver(analysis: Pick<BeatAnalysis, 'beats' | 'onsets'>, offset = 0): AnchorResolver {
  return (anchor) => {
    const ref = parseBeatRef(anchor.ref);
    if (ref === undefined) {
      throw audioError(
        'OMNI_AUDIO_BAD_ANALYSIS',
        `Beat anchor "${anchor.id}" has ref "${anchor.ref}"; use "12" or "onset:3".`,
        {
          path: `anchors.${anchor.id}.ref`,
        },
      );
    }
    const list = analysis[ref.list];
    const time = list[ref.index];
    if (time === undefined) {
      throw audioError(
        'OMNI_AUDIO_BAD_ANALYSIS',
        `Beat anchor "${anchor.id}" points at ${ref.list === 'beats' ? 'beat' : 'onset'} ${ref.index}, but ${list.length} were found.`,
        { path: `anchors.${anchor.id}.ref` },
      );
    }
    return { time: time + offset };
  };
}
