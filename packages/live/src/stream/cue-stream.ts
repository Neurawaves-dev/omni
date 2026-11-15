/**
 * The streaming cue-script parser (R15.1): model text goes in as it
 * streams, and out come units, one per sentence, each with its words, its
 * cues and markers placed between words, its speaker and the pauses around
 * it. Units are parsed with @omni/speech's parser, so the cue language is
 * the one T7 defines. A unit that does not parse is spoken without its cues
 * (the error is reported), and a unit whose text the guard blocks is not
 * spoken at all. Browser-safe.
 */
import type { OmniError } from '@omni/core';
import {
  type CueNode,
  type GuardIssue,
  type GuardOptions,
  guardText,
  type MarkNode,
  type PlanTimed,
  type PlanWord,
  planScript,
  type Script,
  tryParseScript,
} from '@omni/speech/core';
import { liveError } from '../errors.ts';
import { type SplitterOptions, UnitSplitter } from './split.ts';

/** A cue or marker of a unit, with its place among the unit's words and the turn's cues. */
export type UnitCue = {
  kind: 'cue' | 'mark';
  /** Position among the turn's cues (markers count separately), in script order. */
  index: number;
  verb: string;
  args: string[];
  edge: 'start' | 'end';
  offset: number;
  span: boolean;
  /** The unit word it fires at the start of (-1: none follows in the unit), and the one an @end cue fires at the end of (-1: none precedes). */
  next: number;
  prev: number;
  /** The node, for the scheduler (resolveTimed). */
  timed: PlanTimed;
};

export type CueUnit = {
  /** Position in the turn. */
  index: number;
  /** The unit's cue-script source, as the model wrote it. */
  source: string;
  script: Script;
  speaker: string | null;
  /** Narration words, in order. */
  words: PlanWord[];
  /** Index of the first word over the turn's narration. */
  firstWord: number;
  /** What to send for speech: the narration, with [directions] inline when `directions` is on. */
  speech: string;
  /** The narration without cues or directions, for transcripts. */
  text: string;
  cues: UnitCue[];
  /** Seconds of silence before and after the unit's speech. */
  pauseBefore: number;
  pauseAfter: number;
  /** A parse error: the unit is spoken without its cues. */
  error: OmniError | null;
  /** Guard issues: the unit is not spoken and its cues are dropped. */
  blocked: GuardIssue[];
};

export type CueStreamOptions = SplitterOptions & {
  /** Keep [directions] in the speech text (for voices that take them). Default false. */
  directions?: boolean;
  guard?: GuardOptions;
  /** The speaker before the first turn marker. Default null. */
  speaker?: string | null;
};

const stripCues = (source: string) =>
  source
    .replace(/\\[{}[\]@\\]/g, ' ')
    .replace(/\{[^}\n]*\}?/g, ' ')
    .replace(/\[[^\]\n]*\]?/g, ' ')
    .replace(/[{}[\]\\]/g, ' ');

/** An incremental parser from streamed model text to speakable units. */
export class CueStream {
  readonly #splitter: UnitSplitter;
  readonly #options: CueStreamOptions;
  #speaker: string | null;
  #units = 0;
  #words = 0;
  #cues = 0;
  #marks = 0;
  #carryPause = 0;
  #text = '';

  constructor(options: CueStreamOptions = {}) {
    this.#options = options;
    this.#splitter = new UnitSplitter(options);
    this.#speaker = options.speaker ?? null;
  }

  /** Model text so far (the raw stream). */
  get received(): string {
    return this.#text;
  }

  /** Feed a text delta; returns the units it completed. */
  push(delta: string): CueUnit[] {
    this.#text += delta;
    return this.#build(this.#splitter.push(delta));
  }

  /** End of the stream: the last unit, if any. */
  flush(): CueUnit[] {
    return this.#build(this.#splitter.flush());
  }

  #build(sources: string[]): CueUnit[] {
    const out: CueUnit[] = [];
    for (const source of sources) {
      const unit = this.#unit(source);
      if (unit !== null) out.push(unit);
    }
    return out;
  }

  #unit(source: string): CueUnit | null {
    let parsed = tryParseScript(source);
    let error: OmniError | null = null;
    if (!parsed.ok) {
      error = liveError(
        'OMNI_LIVE_CUE',
        `A sentence has a malformed cue, so it is spoken without cues: ${source.trim()}`,
        {
          cause: parsed.errors[0],
          details: { source, errors: parsed.errors.map((e) => e.message) },
        },
      );
      parsed = tryParseScript(stripCues(source));
      if (!parsed.ok) return null;
    }
    const script = parsed.script;
    const plan = planScript(script);
    const turn = script.body.find((n) => n.type === 'turn');
    if (turn !== undefined && turn.type === 'turn') this.#speaker = turn.speaker;
    const segment = plan.segments[0];
    const words = plan.words;
    const timed = plan.timed;
    if (words.length === 0 && timed.length === 0) {
      // Only pauses: carry their silence to the next unit.
      this.#carryPause += plan.trailingPause + plan.segments.reduce((a, s) => a + s.pauseBefore, 0);
      return null;
    }
    // Segments after the first (a mid-unit pause or turn) are joined; the splitter puts pauses at unit ends.
    const text = plan.segments.map((s) => s.spoken.trim()).join(' ');
    let speech = text;
    if (this.#options.directions === true) {
      speech = plan.segments
        .map((s) => {
          let t = s.spoken;
          for (const d of [...s.directions].reverse()) t = `${t.slice(0, d.at)}[${d.value}]${t.slice(d.at)}`;
          return t.trim();
        })
        .join(' ');
    }
    const blocked = [
      ...guardText(text, this.#options.guard),
      ...plan.segments.flatMap((s) => s.directions.flatMap((d) => guardText(d.value, this.#options.guard))),
    ];
    const cues: UnitCue[] = timed.map((t) => {
      const node = t.node as CueNode | MarkNode;
      const isCue = node.type === 'cue';
      return {
        kind: isCue ? 'cue' : 'mark',
        index: isCue ? this.#cues++ : this.#marks++,
        verb: isCue ? (node as CueNode).verb : 'mark',
        args: isCue ? [...(node as CueNode).args] : [(node as MarkNode).name],
        edge: node.edge,
        offset: node.offset,
        span: node.span,
        next: t.next,
        prev: t.prev,
        timed: t,
      };
    });
    const unit: CueUnit = {
      index: this.#units++,
      source,
      script,
      speaker: segment?.speaker ?? this.#speaker,
      words,
      firstWord: this.#words,
      speech,
      text,
      cues,
      pauseBefore: this.#carryPause + (segment?.pauseBefore ?? 0),
      pauseAfter: plan.trailingPause,
      error,
      blocked,
    };
    this.#carryPause = 0;
    this.#words += words.length;
    return unit;
  }
}

/** Parse a whole reply at once: the same units as streaming it in any chunks. */
export function parseUnits(text: string, options: CueStreamOptions = {}): CueUnit[] {
  const stream = new CueStream(options);
  return [...stream.push(text), ...stream.flush()];
}
