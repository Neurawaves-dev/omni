/**
 * Which word is being spoken. The Omni engine plays each sentence on the audio
 * clock and tells the page when a sentence starts (its transcript grows by that
 * sentence). The voice's own word times for that sentence come from the speech
 * provider, so the page keeps a copy of them as they pass through, and finds the
 * word at any moment from the sentence's start and those times. Nothing here
 * reads a clock: the caller says what time it is.
 */
import type { SpeechProvider } from '@omni/speech/core';

/** Words as the transcript shows them: split on white space. */
export const splitWords = (text: string): string[] => text.split(/\s+/).filter((w) => w !== '');

/** The word times of one sentence, in seconds from the start of its audio. */
export type VoiceWord = { s: number; e: number };

/** One sentence that has started playing. */
export type SpokenUnit = {
  /** Session time its audio began. */
  start: number;
  /** Words of the transcript before this sentence in the same reply. */
  offset: number;
  /** How many words of the transcript this sentence has. */
  count: number;
  /** What the voice said about its words; null when it gave none. */
  voice: readonly VoiceWord[] | null;
};

/** Seconds a word takes when the voice gave no times: a plain estimate. */
export const FALLBACK_WORD_SECONDS = 0.38;

/**
 * The index (over the whole reply) of the word at session time `t`, or -1 before the first word. After the last
 * word of the last sentence it stays on that word, so a highlight does not blink off between sentences.
 */
export function wordAt(units: readonly SpokenUnit[], t: number): number {
  let unit: SpokenUnit | undefined;
  for (const u of units) if (u.start <= t) unit = u;
  if (unit === undefined || unit.count === 0) return -1;
  const local = t - unit.start;
  let index: number;
  if (unit.voice !== null && unit.voice.length > 0) {
    index = 0;
    unit.voice.forEach((w, j) => {
      if (w.s <= local) index = j;
    });
    // The voice and the transcript can split words differently; spread one over the other.
    if (unit.voice.length !== unit.count)
      index = Math.min(unit.count - 1, Math.floor((index * unit.count) / unit.voice.length));
  } else {
    index = Math.min(unit.count - 1, Math.floor(local / FALLBACK_WORD_SECONDS));
  }
  return unit.offset + Math.max(0, index);
}

/**
 * The sentence an assistant transcript just added: its text is the whole reply heard so far, so the new
 * sentence is what follows the text of the last event.
 */
export function addedText(previous: string, now: string): string {
  return now.startsWith(previous) ? now.slice(previous.length).trim() : now.trim();
}

const norm = (s: string): string => s.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

/**
 * A speech provider that keeps the word times of what it synthesizes. The engine asks for sentences in order,
 * but their answers can arrive out of order, so each is stored under its request number; `take` hands out the
 * oldest not yet taken whose text matches (else the oldest), which stays right when one sentence is skipped.
 */
export function trackWords(provider: SpeechProvider): {
  provider: SpeechProvider;
  take(sentence: string): readonly VoiceWord[] | null;
} {
  type Entry = { text: string; words: VoiceWord[] | null; taken: boolean };
  const entries: Entry[] = [];
  const wrapped: SpeechProvider = {
    ...provider,
    async synthesize(request) {
      const entry: Entry = { text: request.text, words: null, taken: false };
      entries.push(entry);
      const result = await provider.synthesize(request);
      entry.words = result.words.map((w) => ({ s: w.start, e: w.end }));
      return result;
    },
  };
  return {
    provider: wrapped,
    take(sentence) {
      const open = entries.filter((e) => !e.taken && e.words !== null);
      const entry = open.find((e) => norm(e.text) === norm(sentence)) ?? open[0];
      if (entry === undefined) return null;
      entry.taken = true;
      return entry.words;
    },
  };
}
