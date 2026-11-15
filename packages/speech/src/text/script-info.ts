/**
 * Small facts about text: grapheme counts and splits (caption line lengths
 * count graphemes, so an Arabic letter with its harakat is one character), and
 * the base direction of a line. Browser-safe: Intl.Segmenter only.
 */

let segmenter: Intl.Segmenter | undefined;

function graphemeSegmenter(): Intl.Segmenter {
  segmenter ??= new Intl.Segmenter('und', { granularity: 'grapheme' });
  return segmenter;
}

/** The grapheme clusters of a string. */
export function graphemes(text: string): string[] {
  return Array.from(graphemeSegmenter().segment(text), (s) => s.segment);
}

/** Number of grapheme clusters. */
export function graphemeCount(text: string): number {
  let n = 0;
  for (const _ of graphemeSegmenter().segment(text)) n++;
  return n;
}

const RTL_LETTER =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;
const LETTER = /\p{L}/u;

/** "rtl" when the first letter is in a right-to-left script, else "ltr". */
export function textDirection(text: string): 'ltr' | 'rtl' {
  for (const c of text) {
    if (LETTER.test(c)) return RTL_LETTER.test(c) ? 'rtl' : 'ltr';
  }
  return 'ltr';
}

const RTL_LANGUAGES = new Set(['ar', 'he', 'fa', 'ur', 'ps', 'sd', 'ug', 'yi', 'dv', 'ckb']);

/** True for languages written right to left (by the primary subtag of a BCP-47 tag). */
export function isRtlLanguage(tag: string | undefined): boolean {
  return RTL_LANGUAGES.has((tag ?? '').split(/[-_]/)[0]?.toLowerCase() ?? '');
}
