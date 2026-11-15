/**
 * Splitting a speech plan into provider requests. Each segment (the speech
 * between pauses and speaker turns) is one request unless its text is over
 * the provider's byte limit; then it splits after a sentence, else after a
 * clause, else between words. Directions go inline when the provider
 * supports them. Browser-safe.
 */
import { speechError } from '../errors.ts';
import type { PlanSegment, PlanWord, SpeechPlan } from '../script/plan.ts';
import { endsClause, endsSentence } from '../text/tokens.ts';

export type SpeechChunk = {
  segment: number;
  speaker: string | null;
  /** Global indices of the words this request speaks: [firstWord, endWord). */
  firstWord: number;
  endWord: number;
  /** The text sent to the provider. */
  text: string;
};

const encoder = new TextEncoder();
const bytesOf = (text: string) => encoder.encode(text).length;

/** The text of words [from, to) of a segment, with its directions when wanted, whitespace collapsed. */
export function chunkText(
  segment: PlanSegment,
  words: readonly PlanWord[],
  from: number,
  to: number,
  directions: boolean,
): string {
  const a = from === segment.firstWord ? 0 : (words[from] as PlanWord).start;
  const b = to === segment.endWord ? segment.spoken.length : (words[to] as PlanWord).start;
  let out = '';
  let pos = a;
  if (directions) {
    for (const d of segment.directions) {
      const inside = d.at >= a && (d.at < b || (to === segment.endWord && d.at === b));
      if (!inside) continue;
      out += `${segment.spoken.slice(pos, d.at)} [${d.value}] `;
      pos = d.at;
    }
  }
  out += segment.spoken.slice(pos, b);
  return out.replace(/\s+/gu, ' ').trim();
}

/** Requests for a plan, each at most `maxBytes` of UTF-8. */
export function planChunks(plan: SpeechPlan, options: { maxBytes: number; directions: boolean }): SpeechChunk[] {
  const chunks: SpeechChunk[] = [];
  for (const segment of plan.segments) {
    let from = segment.firstWord;
    while (from < segment.endWord) {
      let to = from + 1;
      let sentence = -1;
      let clause = -1;
      const fits = (end: number) =>
        bytesOf(chunkText(segment, plan.words, from, end, options.directions)) <= options.maxBytes;
      if (!fits(to)) {
        throw speechError(
          'OMNI_SPEECH_BAD_OPTIONS',
          `The word "${(plan.words[from] as PlanWord).text.slice(0, 40)}" alone is over the provider's limit of ${options.maxBytes} bytes.`,
        );
      }
      while (to < segment.endWord && fits(to + 1)) {
        const w = plan.words[to - 1] as PlanWord;
        if (endsSentence(w.text)) sentence = to;
        else if (endsClause(w.text)) clause = to;
        to++;
      }
      if (to < segment.endWord) {
        // Over the limit before the segment ends: cut after the last sentence, else clause, that fits.
        const last = plan.words[to - 1] as PlanWord;
        if (endsSentence(last.text)) sentence = to;
        if (sentence > from) to = sentence;
        else if (clause > from) to = clause;
      }
      chunks.push({
        segment: segment.index,
        speaker: segment.speaker,
        firstWord: from,
        endWord: to,
        text: chunkText(segment, plan.words, from, to, options.directions),
      });
      from = to;
    }
  }
  return chunks;
}
