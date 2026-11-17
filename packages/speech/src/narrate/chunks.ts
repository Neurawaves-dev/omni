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
  /** The text sent to the provider (Arabic numbers written as words). */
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

/**
 * Requests for a plan, each at most `maxBytes` of UTF-8. `speak` turns a
 * chunk's text into the text sent (numbers written as words, for Arabic):
 * the limit counts what is sent.
 */
export function planChunks(
  plan: SpeechPlan,
  options: { maxBytes: number; directions: boolean; speak?: (text: string) => string },
): SpeechChunk[] {
  const speak = options.speak ?? ((text: string) => text);
  const chunks: SpeechChunk[] = [];
  for (const segment of plan.segments) {
    let from = segment.firstWord;
    while (from < segment.endWord) {
      const fits = (end: number) =>
        bytesOf(speak(chunkText(segment, plan.words, from, end, options.directions))) <= options.maxBytes;
      if (!fits(from + 1)) {
        throw speechError(
          'OMNI_SPEECH_BAD_OPTIONS',
          `The word "${(plan.words[from] as PlanWord).text.slice(0, 40)}" alone is over the provider's limit of ${options.maxBytes} bytes.`,
        );
      }
      // The most words that fit (the byte count only grows with more words).
      let to = segment.endWord;
      if (!fits(to)) {
        let lo = from + 1;
        let hi = to;
        while (hi - lo > 1) {
          const mid = (lo + hi) >>> 1;
          if (fits(mid)) lo = mid;
          else hi = mid;
        }
        to = lo;
        // Cut after the last sentence that fits, else the last clause.
        let cut = -1;
        for (let k = to; k > from && cut < 0; k--) if (endsSentence((plan.words[k - 1] as PlanWord).text)) cut = k;
        for (let k = to; k > from && cut < 0; k--) if (endsClause((plan.words[k - 1] as PlanWord).text)) cut = k;
        if (cut > from) to = cut;
      }
      chunks.push({
        segment: segment.index,
        speaker: segment.speaker,
        firstWord: from,
        endWord: to,
        text: speak(chunkText(segment, plan.words, from, to, options.directions)),
      });
      from = to;
    }
  }
  return chunks;
}
