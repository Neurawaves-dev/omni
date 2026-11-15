/**
 * From a script AST to a speech plan: the spoken words in order, the speech
 * segments between pauses and speaker turns, and each cue and marker placed
 * between two words. A cue fires at the start of the next word (a cue inside
 * a word counts as before it, one between a word and its trailing
 * punctuation as after it); with `@end` it fires at the end of the word
 * before it. Browser-safe.
 */
import { speechError } from '../errors.ts';
import { type TextWord, textWords } from '../text/tokens.ts';
import type { CueNode, MarkNode, Script } from './ast.ts';

export type PlanWord = {
  /** Index among all words of the script. */
  index: number;
  /** Display text, with punctuation that stands next to it. */
  text: string;
  segment: number;
  /** UTF-16 range of the word in its segment's spoken text. */
  start: number;
  end: number;
  speaker: string | null;
};

export type PlanDirection = { at: number; value: string };

export type PlanSegment = {
  index: number;
  speaker: string | null;
  /** The narration of the segment: text nodes joined, without cues or directions. */
  spoken: string;
  /** Directions with their offsets in `spoken`. */
  directions: PlanDirection[];
  /** Seconds of silence before the segment (the pauses since the previous one). */
  pauseBefore: number;
  firstWord: number;
  /** One past the last word. */
  endWord: number;
};

export type PlanTimed = {
  kind: 'cue' | 'mark';
  /** Position among cues and markers, in script order. */
  order: number;
  /** For cues, position among cues; for markers, among markers. */
  index: number;
  /** Anchor id: `cue-<index>` for cues, the marker's name for markers. */
  id: string;
  node: CueNode | MarkNode;
  /** The word the cue fires at the start of, or -1 when no word follows. */
  next: number;
  /** The word an `@end` cue fires at the end of, or -1 when none precedes. */
  prev: number;
};

export type SpeechPlan = {
  segments: PlanSegment[];
  words: PlanWord[];
  timed: PlanTimed[];
  /** Seconds of silence after the last segment. */
  trailingPause: number;
  /** Speakers in order of first turn. */
  speakers: string[];
};

type RawSegment = {
  speaker: string | null;
  spoken: string;
  directions: PlanDirection[];
  pauseBefore: number;
  events: { node: CueNode | MarkNode; at: number }[];
  words: TextWord[];
  first: number;
};

/** Plan a parsed script. */
export function planScript(script: Script): SpeechPlan {
  const raws: RawSegment[] = [];
  const speakers: string[] = [];
  let speaker: string | null = null;
  let pending = 0;
  const fresh = (who: string | null, pauseBefore: number): RawSegment => ({
    speaker: who,
    spoken: '',
    directions: [],
    pauseBefore,
    events: [],
    words: [],
    first: 0,
  });
  let current = fresh(null, 0);
  for (const node of script.body) {
    switch (node.type) {
      case 'text':
        current.spoken += node.value;
        break;
      case 'direction':
        current.directions.push({ at: current.spoken.length, value: node.value });
        break;
      case 'cue':
      case 'mark':
        current.events.push({ node, at: current.spoken.length });
        break;
      case 'pause':
        // A pause ends the segment; the silence goes before the next one.
        pending += node.seconds;
        raws.push(current);
        current = fresh(speaker, pending);
        pending = 0;
        break;
      case 'turn':
        speaker = node.speaker;
        if (!speakers.includes(speaker)) speakers.push(speaker);
        raws.push(current);
        current = fresh(speaker, 0);
        break;
    }
  }
  raws.push(current);

  const words: PlanWord[] = [];
  const segments: PlanSegment[] = [];
  let carry = 0;
  for (const raw of raws) {
    raw.words = textWords(raw.spoken);
    raw.first = words.length;
    if (raw.words.length === 0) {
      // Silence only: its pause carries over to the next segment that speaks.
      carry += raw.pauseBefore;
      continue;
    }
    const seg = segments.length;
    for (const w of raw.words) {
      words.push({ index: words.length, text: w.text, segment: seg, start: w.start, end: w.end, speaker: raw.speaker });
    }
    segments.push({
      index: seg,
      speaker: raw.speaker,
      spoken: raw.spoken,
      directions: raw.directions,
      pauseBefore: carry + raw.pauseBefore,
      firstWord: raw.first,
      endWord: words.length,
    });
    carry = 0;
  }

  const timed: PlanTimed[] = [];
  let cues = 0;
  let marks = 0;
  for (const raw of raws) {
    for (const event of raw.events) {
      // The next word is the first whose letters end after the cue: a cue inside a word counts as before it,
      // and one between a word and its trailing punctuation ("line{cue}.") as after it.
      const k = raw.words.findIndex((w) => w.coreEnd > event.at);
      const after = raw.first + raw.words.length;
      const next = k >= 0 ? raw.first + k : after < words.length ? after : -1;
      const isCue = event.node.type === 'cue';
      const index = isCue ? cues++ : marks++;
      timed.push({
        kind: isCue ? 'cue' : 'mark',
        order: timed.length,
        index,
        id: isCue ? `cue-${index}` : (event.node as MarkNode).name,
        node: event.node,
        next,
        prev: (next < 0 ? words.length : next) - 1,
      });
    }
  }
  return { segments, words, timed, trailingPause: carry, speakers };
}

/** The cue of a plan by verb and target (first argument), counting occurrences from 0. */
export function findTimed(
  plan: Pick<SpeechPlan, 'timed'>,
  verb: string,
  target?: string,
  occurrence = 0,
): PlanTimed | undefined {
  let seen = 0;
  for (const t of plan.timed) {
    if (t.node.type !== 'cue' || t.node.verb !== verb) continue;
    if (target !== undefined && t.node.args[0] !== target) continue;
    if (seen++ === occurrence) return t;
  }
  return undefined;
}

/** Throw OMNI_SPEECH_BAD_OPTIONS for a value outside a range. */
export function checkRange(name: string, value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw speechError(
      'OMNI_SPEECH_BAD_OPTIONS',
      `${name} must be a number from ${min} to ${max}, got ${String(value)}.`,
    );
  }
  return value;
}
