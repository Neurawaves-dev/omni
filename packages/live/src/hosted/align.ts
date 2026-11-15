/**
 * Transcript pacing (design 15b): the platform streams the agent's
 * transcript in step with audio playback, so the arrival time of each chunk
 * says when its words are heard. This aligns that heard transcript to the
 * spoken text the chat-completions endpoint sent (over parts normalized by
 * @omni/speech, with its alignment costs, so a platform that writes "42" as
 * "forty-two" or drops punctuation still lines up), and estimates when each
 * spoken word starts: the arrival of its chunk, plus the characters before it
 * in that chunk at the speaking rate measured from earlier chunks, plus the
 * pauses voices make at sentence and clause ends. Browser-safe; times are
 * whatever clock the caller passes.
 */
import { ALIGN_COSTS, isNear, normalizeToken } from '@omni/speech/core';

/** A word of a text: its UTF-16 range and the range of its letters and digits (punctuation excluded). */
export type TextWord = { text: string; start: number; end: number; coreStart: number; coreEnd: number };

/** Words split at whitespace. */
export function wordsOf(text: string): TextWord[] {
  const out: TextWord[] = [];
  for (const m of text.matchAll(/\S+/gu)) {
    const start = m.index ?? 0;
    const word = m[0];
    let coreStart = -1;
    let coreEnd = -1;
    let i = 0;
    for (const ch of word) {
      if (/[\p{L}\p{N}]/u.test(ch)) {
        if (coreStart < 0) coreStart = i;
        coreEnd = i + ch.length;
      }
      i += ch.length;
    }
    out.push({
      text: word,
      start,
      end: start + word.length,
      coreStart: start + Math.max(0, coreStart),
      coreEnd: start + (coreEnd < 0 ? word.length : coreEnd),
    });
  }
  return out;
}

/**
 * The word a cue at character `offset` belongs to, by the cue language's
 * rule: a start cue fires at the first word whose letters end after it (a
 * cue inside a word counts as before it, one before trailing punctuation as
 * after the word); an `@end` cue at the last word whose letters end at or
 * before it. -1 when there is none.
 */
export function cueTarget(words: readonly TextWord[], offset: number, edge: 'start' | 'end'): number {
  if (edge === 'start') return words.findIndex((w) => w.coreEnd > offset);
  for (let i = words.length - 1; i >= 0; i--) if ((words[i] as TextWord).coreEnd <= offset) return i;
  return -1;
}

export type PacedAlignmentOptions = {
  lang?: string;
  /** Seconds per character before the rate is measured. Default 0.068 (about 150 words a minute). */
  charSeconds?: number;
};

type Chunk = { from: number; to: number; at: number };

const MIN_RATE = 0.03;
const MAX_RATE = 0.15;
/** Pauses voices make after a sentence end and after a clause mark (seconds), and the marks themselves. */
const SENTENCE_PAUSE = 0.25;
const CLAUSE_PAUSE = 0.08;
const PAUSE_MARKS = /(?:([.!?\u2026\u061F\u06D4\u3002\uFF01\uFF1F])|[,;:\u060C\u061B])["'\u2019\u201D\u00BB)\]]*\s/gu;

/** One reply: its spoken text, the heard transcript with arrival times, and where they meet. */
export class PacedAlignment {
  readonly #lang: string | undefined;
  #rate: number;
  #spoken = '';
  #heard = '';
  #chunks: Chunk[] = [];
  #spokenWords: TextWord[] = [];
  #heardWords: TextWord[] = [];
  /** Spoken word index to heard word index, or -1. */
  #match: number[] = [];
  #reached = -1;
  #dirty = false;

  constructor(options: PacedAlignmentOptions = {}) {
    this.#lang = options.lang;
    this.#rate = clampRate(options.charSeconds ?? 0.068);
  }

  get spoken(): string {
    return this.#spoken;
  }

  get heard(): string {
    return this.#heard;
  }

  /** Seconds per character, measured from chunk arrivals. */
  get rate(): number {
    return this.#rate;
  }

  get spokenWords(): readonly TextWord[] {
    return this.#spokenWords;
  }

  get heardWords(): readonly TextWord[] {
    this.#update();
    return this.#heardWords;
  }

  /** The last spoken word known to be heard, or -1. It never goes back. */
  get reached(): number {
    this.#update();
    return this.#reached;
  }

  /** Arrival time of the first heard chunk, or null. */
  get firstHeard(): number | null {
    return this.#chunks[0]?.at ?? null;
  }

  /** Set the spoken text so far (it only grows). */
  setSpoken(text: string): void {
    if (text === this.#spoken) return;
    this.#spoken = text;
    this.#spokenWords = wordsOf(text);
    this.#dirty = true;
  }

  /** Add a transcript delta that arrived at time `at`. */
  hear(delta: string, at: number): void {
    if (delta === '') return;
    const previous = this.#chunks[this.#chunks.length - 1];
    if (previous !== undefined && at > previous.at) {
      const chars = this.#heard.length - previous.from;
      const spoken = at - previous.at - this.#pauses(previous.from, this.#heard.length);
      if (chars > 0 && spoken > 0) {
        const sample = clampRate(spoken / chars);
        this.#rate = clampRate(this.#rate * 0.6 + sample * 0.4);
      }
    }
    const from = this.#heard.length;
    this.#heard += delta;
    this.#chunks.push({ from, to: this.#heard.length, at });
    this.#heardWords = wordsOf(this.#heard);
    this.#dirty = true;
  }

  /** Seconds of the pauses voices make at sentence and clause ends in heard[from, to). */
  #pauses(from: number, to: number): number {
    let s = 0;
    for (const m of this.#heard.slice(from, to).matchAll(PAUSE_MARKS))
      s += m[1] === undefined ? CLAUSE_PAUSE : SENTENCE_PAUSE;
    return s;
  }

  /**
   * Estimated start time of heard word `j`: its chunk's arrival, plus the
   * characters before it in the chunk at the measured rate and the pauses at
   * sentence and clause ends among them.
   */
  heardStart(j: number): number | null {
    const w = this.#heardWords[j];
    if (w === undefined) return null;
    let k = this.#chunks.length - 1;
    while (k > 0 && (this.#chunks[k] as Chunk).from > w.start) k--;
    const chunk = this.#chunks[k] as Chunk;
    const next = this.#chunks[k + 1];
    let t = chunk.at + Math.max(0, w.start - chunk.from) * this.#rate + this.#pauses(chunk.from, w.start);
    if (next !== undefined) t = Math.min(t, next.at);
    return t;
  }

  /**
   * Estimated start time of spoken word `i`, or null while it is not heard.
   * A word the transcript skipped takes the time of the next heard word.
   */
  start(i: number): number | null {
    this.#update();
    if (i < 0 || i > this.#reached) return null;
    for (let k = i; k <= this.#reached; k++) {
      const j = this.#match[k] ?? -1;
      if (j >= 0) return this.heardStart(j);
    }
    return null;
  }

  /** Estimated end time of spoken word `i`: its start plus its length at the rate, but not after the next word starts. */
  end(i: number): number | null {
    const s = this.start(i);
    if (s === null) return null;
    const w = this.#spokenWords[i] as TextWord;
    let t = s + (w.end - w.start) * this.#rate;
    const next = this.start(i + 1);
    if (next !== null) t = Math.min(t, Math.max(s, next));
    return t;
  }

  #update(): void {
    if (!this.#dirty) return;
    this.#dirty = false;
    const sParts: string[] = [];
    const sOwner: number[] = [];
    this.#spokenWords.forEach((w, i) => {
      for (const p of normalizeToken(w.text, this.#lang)) {
        sParts.push(p);
        sOwner.push(i);
      }
    });
    const hParts: string[] = [];
    const hOwner: number[] = [];
    this.#heardWords.forEach((w, j) => {
      for (const p of normalizeToken(w.text, this.#lang)) {
        hParts.push(p);
        hOwner.push(j);
      }
    });
    const pairs = alignPrefix(sParts, hParts);
    const match = this.#spokenWords.map(() => -1);
    pairs.forEach((j, k) => {
      if (j < 0) return;
      const owner = sOwner[k] as number;
      if ((match[owner] as number) < 0) match[owner] = hOwner[j] as number;
    });
    this.#match = match;
    let reached = -1;
    match.forEach((j, i) => {
      if (j >= 0) reached = i;
    });
    this.#reached = Math.max(this.#reached, reached);
  }
}

function clampRate(r: number): number {
  return Number.isFinite(r) ? Math.min(MAX_RATE, Math.max(MIN_RATE, r)) : 0.068;
}

/**
 * Align the heard parts to a prefix of the spoken parts (the transcript is a
 * prefix of what was sent): Needleman-Wunsch with @omni/speech's costs, but
 * the spoken text after the last heard part costs nothing, and of equal
 * alignments the one ending earliest wins, so a repeated word is never
 * matched ahead of where speech is. Returns, per spoken part, the heard part
 * it pairs with, or -1.
 */
function alignPrefix(spoken: readonly string[], heard: readonly string[]): number[] {
  const m = heard.length;
  const n = Math.min(spoken.length, Math.ceil(m * 1.5) + 24);
  const pairs = spoken.map(() => -1);
  if (n === 0 || m === 0) return pairs;
  const { gap, near, substitute } = ALIGN_COSTS;
  const cost = (a: string, b: string) => (a === b ? 0 : isNear(a, b) ? near : substitute);
  const w = m + 1;
  const dp = new Float64Array((n + 1) * w);
  const move = new Uint8Array((n + 1) * w);
  for (let j = 1; j <= m; j++) {
    dp[j] = j * gap;
    move[j] = 2;
  }
  for (let i = 1; i <= n; i++) {
    dp[i * w] = i * gap;
    move[i * w] = 1;
    for (let j = 1; j <= m; j++) {
      const diag = (dp[(i - 1) * w + j - 1] as number) + cost(spoken[i - 1] as string, heard[j - 1] as string);
      const up = (dp[(i - 1) * w + j] as number) + gap;
      const left = (dp[i * w + j - 1] as number) + gap;
      let best = diag;
      let mv = 0;
      if (up < best) {
        best = up;
        mv = 1;
      }
      if (left < best) {
        best = left;
        mv = 2;
      }
      dp[i * w + j] = best;
      move[i * w + j] = mv;
    }
  }
  // Free spoken suffix: end at the earliest spoken position with the least cost.
  let end = 0;
  for (let i = 1; i <= n; i++) if ((dp[i * w + m] as number) < (dp[end * w + m] as number) - 1e-9) end = i;
  let i = end;
  let j = m;
  while (i > 0 && j > 0) {
    const mv = move[i * w + j];
    if (mv === 0) {
      pairs[i - 1] = j - 1;
      i--;
      j--;
    } else if (mv === 1) i--;
    else j--;
  }
  return pairs;
}
