/**
 * Narration words. Text splits on whitespace into tokens; a token with a
 * letter or a digit is a spoken word, and a token of punctuation alone (a
 * dash, an ellipsis) rides with the word before it (or after it, at the
 * start). A no-break or thin space between digit groups does not split, so
 * French "1 234" stays one number. Browser-safe.
 */

export type Token = { text: string; start: number; end: number };

/** A spoken word: its display text (with attached punctuation), the UTF-16 range of the word itself, and where its letters end. */
export type TextWord = { text: string; start: number; end: number; coreEnd: number };

const GROUP_SPACE = /[\u00A0\u202F\u2009]/;
const SPACE = /\s/u;
const WORDLIKE = /[\p{L}\p{N}]/u;
const DIGIT = /[0-9\u0660-\u0669\u06F0-\u06F9]/;

/** True when a token holds a letter or a digit. */
export const isWordToken = (text: string): boolean => WORDLIKE.test(text);

/** Whitespace-separated tokens with their UTF-16 ranges. */
export function splitTokens(text: string): Token[] {
  const tokens: Token[] = [];
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    let space = SPACE.test(c);
    if (space && GROUP_SPACE.test(c) && start >= 0 && DIGIT.test(text[i - 1] ?? '')) {
      // "1 234": a group space between a digit and exactly three more digits joins them.
      const next = text.slice(i + 1, i + 5);
      if (/^[0-9\u0660-\u0669\u06F0-\u06F9]{3}(?![0-9\u0660-\u0669\u06F0-\u06F9])/.test(next)) space = false;
    }
    if (space) {
      if (start >= 0) tokens.push({ text: text.slice(start, i), start, end: i });
      start = -1;
    } else if (start < 0) start = i;
  }
  if (start >= 0) tokens.push({ text: text.slice(start), start, end: text.length });
  return tokens;
}

/** The spoken words of a narration text, punctuation-only tokens attached to their neighbours. */
export function textWords(text: string): TextWord[] {
  const words: TextWord[] = [];
  let leading = '';
  for (const token of splitTokens(text)) {
    if (isWordToken(token.text)) {
      // Where the letters, digits and marks end: trailing punctuation does not count.
      const core = /[\p{L}\p{N}\p{M}][^\p{L}\p{N}\p{M}]*$/u.exec(token.text);
      const width = (core?.[0].codePointAt(0) ?? 0) > 0xffff ? 2 : 1;
      const coreEnd = token.start + (core === null ? token.text.length : core.index + width);
      words.push({
        text: leading === '' ? token.text : `${leading} ${token.text}`,
        start: token.start,
        end: token.end,
        coreEnd,
      });
      leading = '';
    } else {
      const last = words[words.length - 1];
      if (last !== undefined) last.text = `${last.text} ${token.text}`;
      else leading = leading === '' ? token.text : `${leading} ${token.text}`;
    }
  }
  return words;
}

const SENTENCE_END = /[.!?\u2026\u061F\u06D4\u3002\uFF01\uFF1F]["'\u2019\u201D\u00BB)\]]*$/u;
const CLAUSE_END = /[,;:\u060C\u061B\u3001\uFF0C]["'\u2019\u201D\u00BB)\]]*$/u;

/** A word that ends a sentence (". ! ? … ؟"). */
export const endsSentence = (text: string): boolean => SENTENCE_END.test(text);

/** A word that ends a clause (", ; : ، ؛"). */
export const endsClause = (text: string): boolean => CLAUSE_END.test(text);
