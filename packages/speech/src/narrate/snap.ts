/**
 * Snapping word starts to the sound (T7c). A provider times words on a coarse
 * grid (80 ms for Neurawaves, T7b) and sometimes far off: after a digit or a
 * sentence end a word can start a second early, or sit at the end of its own
 * span with no length. The decoded audio knows better where speech starts
 * again after a silence. A word that follows a pause (the first word of a
 * request, or one after sentence or clause punctuation) is paired with the
 * onsets the audio has, in order, and moves to its onset when the two
 * disagree by more than `toleranceMs` and at most `maxShiftMs`.
 *
 * Only that word's start is wrong in the recordings, and its end is usually
 * right (T7b fixtures: a word timed 0.6 s early still ends where it ends, and a
 * word with no length sits at its end), so the move is local:
 * - A word that moves earlier keeps its end. The words before it are cut back
 *   to the new start where they overlap it.
 * - A word that moves later takes the words the provider placed between its
 *   old start and the next word that starts at or after the onset along:
 *   their times are squeezed into the space from the onset to that word.
 *   Everything after is untouched.
 * Words nobody measured are left alone, so word order, monotone times and
 * the provider's own timing of running speech survive. Deterministic: the same
 * words and the same audio give the same times. Browser-safe.
 */
import type { AlignedWord } from '../align/align.ts';
import { speechError } from '../errors.ts';
import { pairEdges, speechEdges } from '../onsets/onsets.ts';
import { checkRange } from '../script/plan.ts';
import { endsClause, endsSentence } from '../text/tokens.ts';

export type SnapOptions = {
  /** The farthest an onset may be from a word's provider start for the word to move to it, in ms. 1 to 5000. */
  maxShiftMs: number;
  /**
   * Words whose start is within this many ms of their onset keep the provider's time. Default 20: the
   * detector agrees with exact times (the fake voice) to within 10 ms, so a narration that is already right does
   * not change. 0 to `maxShiftMs`.
   */
  toleranceMs?: number;
};

export const DEFAULT_SNAP_TOLERANCE_MS = 20;

/** Validate the options: the numbers in seconds, or throw OMNI_SPEECH_BAD_OPTIONS. */
export function checkSnapOptions(options: SnapOptions): { maxShift: number; tolerance: number } {
  if (options === null || typeof options !== 'object') {
    throw speechError('OMNI_SPEECH_BAD_OPTIONS', 'snapToOnsets must be an object: { maxShiftMs, toleranceMs? }.');
  }
  const maxShiftMs = checkRange('snapToOnsets.maxShiftMs', options.maxShiftMs, 1, 5000);
  const toleranceMs = checkRange(
    'snapToOnsets.toleranceMs',
    options.toleranceMs ?? Math.min(DEFAULT_SNAP_TOLERANCE_MS, maxShiftMs),
    0,
    maxShiftMs,
  );
  return { maxShift: maxShiftMs / 1000, tolerance: toleranceMs / 1000 };
}

/** Indices of the words that follow a pause the text implies: the first one, and one after a sentence or clause end. */
export function pauseWords(texts: readonly string[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < texts.length; i++) {
    if (i === 0 || endsSentence(texts[i - 1] ?? '') || endsClause(texts[i - 1] ?? '')) out.push(i);
  }
  return out;
}

/**
 * Move words that follow a pause to the onsets of their audio.
 * `onsets` are seconds in the same audio as the words (speechEdges), `duration` its length.
 * Returns new words; `words` is not changed.
 */
export function snapWords(
  words: readonly AlignedWord[],
  texts: readonly string[],
  onsets: readonly number[],
  duration: number,
  options: SnapOptions,
): AlignedWord[] {
  const { maxShift, tolerance } = checkSnapOptions(options);
  const out = words.map((w) => ({ ...w }));
  const total = Math.max(0, duration);
  const candidates = pauseWords(texts).filter((i) => i < out.length);
  if (candidates.length === 0 || onsets.length === 0) return out;
  const paired = pairEdges(
    candidates.map((i) => (words[i] as AlignedWord).start),
    onsets,
    { within: maxShift, skip: 1 },
  );
  candidates.forEach((k, c) => {
    const target = paired[c];
    if (target === null || target === undefined) return;
    const onset = Math.min(Math.max(target, 0), total);
    const word = out[k] as AlignedWord;
    const from = word.start;
    if (Math.abs(onset - from) <= tolerance) return;
    if (onset < from) {
      // Earlier: the word keeps its end, and the words before it end where it starts.
      word.start = onset;
      for (let j = k - 1; j >= 0; j--) {
        const w = out[j] as AlignedWord;
        if (w.start <= onset && w.end <= onset) break;
        w.start = Math.min(w.start, onset);
        w.end = Math.min(w.end, onset);
      }
      return;
    }
    // Later: squeeze the words from this one up to the next that starts at or after the onset into [onset, that start].
    let stop = k + 1;
    while (stop < out.length && (out[stop] as AlignedWord).start < onset) stop++;
    const limit = Math.max(onset, stop < out.length ? (out[stop] as AlignedWord).start : total);
    const squeeze = (t: number) =>
      t >= limit ? t : onset + ((t - from) * (limit - onset)) / Math.max(limit - from, 1e-9);
    for (let j = k; j < stop; j++) {
      const w = out[j] as AlignedWord;
      w.start = squeeze(w.start);
      w.end = Math.max(squeeze(w.end), w.start);
    }
    word.start = onset;
  });
  return out;
}

/** Find the onsets in mono `samples` and snap the words that follow a pause to them. */
export function snapToOnsets(
  words: readonly AlignedWord[],
  texts: readonly string[],
  samples: Float32Array,
  sampleRate: number,
  options: SnapOptions,
): AlignedWord[] {
  checkSnapOptions(options);
  if (samples.length === 0 || words.length === 0) return words.map((w) => ({ ...w }));
  const { onsets } = speechEdges(samples, sampleRate);
  return snapWords(words, texts, onsets, samples.length / sampleRate, options);
}
