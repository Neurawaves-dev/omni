/**
 * Text segmentation: grapheme clusters and words (Intl.Segmenter, which is
 * ICU in V8), scripts that join their letters, and UTF-8 to UTF-16 offsets.
 * All offsets are UTF-16 code unit indexes, as in JavaScript strings.
 */

/**
 * Scripts whose letters connect to their neighbours inside a word: cursive
 * scripts (Arabic and its relatives, Syriac, N'Ko, Mongolian, ...) and the
 * scripts drawn under one headline bar (Devanagari, Bengali, Gurmukhi).
 * Per-letter effects on these never split a shaped run (R5.2, P12).
 */
export const JOINING_SCRIPTS: readonly string[] = [
  'Arabic',
  'Syriac',
  'Nko',
  'Mongolian',
  'Mandaic',
  'Manichaean',
  'Psalter_Pahlavi',
  'Hanifi_Rohingya',
  'Sogdian',
  'Old_Uyghur',
  'Chorasmian',
  'Adlam',
  'Phags_Pa',
  'Devanagari',
  'Bengali',
  'Gurmukhi',
];

const JOINING_CLASS = JOINING_SCRIPTS.map((s) => `\\p{Script=${s}}`).join('');
const JOINING_EXTENDED = JOINING_SCRIPTS.map((s) => `\\p{Script_Extensions=${s}}`).join('');
/** A letter or mark used by a joining script (harakat included), the tatweel, or a zero-width joiner. */
const JOINING_CHAR = new RegExp(`(?:[${JOINING_EXTENDED}](?<=[\\p{L}\\p{M}\\u0640])|\\u200D)`, 'u');
const JOINING_LETTER = new RegExp(`[${JOINING_CLASS}](?<=\\p{L})`, 'u');
const RTL_LETTER =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}\p{Script=Hanifi_Rohingya}](?<=\p{L})/u;
const LETTER = /\p{L}/u;
const WHITESPACE = /^[\s\u200B-\u200F\u2028-\u202F\u2060-\u206F\uFEFF]*$/u;

/** True when the text has a letter of a joining script. */
export function hasJoiningScript(text: string): boolean {
  return JOINING_LETTER.test(text);
}

/** True when the code point is a letter or mark of a joining script, a tatweel or a ZWJ. */
export function isJoiningChar(ch: string): boolean {
  return JOINING_CHAR.test(ch);
}

/** True when the string is empty or only white space and invisible format characters. */
export function isBlank(text: string): boolean {
  return WHITESPACE.test(text);
}

/** Paragraph direction from the first strong letter (UAX #9 rules P2 and P3), LTR when there is none. */
export function detectDirection(text: string): 'ltr' | 'rtl' {
  for (const ch of text) {
    if (!LETTER.test(ch)) continue;
    return RTL_LETTER.test(ch) ? 'rtl' : 'ltr';
  }
  return 'ltr';
}

const segmenters = new Map<string, Intl.Segmenter>();

function segmenter(locale: string | null, granularity: 'grapheme' | 'word'): Intl.Segmenter {
  const key = `${locale ?? ''}|${granularity}`;
  let found = segmenters.get(key);
  if (found === undefined) {
    found = new Intl.Segmenter(locale ?? undefined, { granularity });
    segmenters.set(key, found);
  }
  return found;
}

/** Grapheme cluster boundaries, from 0 to text.length inclusive. */
export function graphemeBoundaries(text: string, locale: string | null = null): number[] {
  const out: number[] = [];
  for (const s of segmenter(locale, 'grapheme').segment(text)) out.push(s.index);
  out.push(text.length);
  return out;
}

export type WordSegment = { start: number; end: number; wordLike: boolean };

/** Word segments covering the whole text, in logical order. */
export function wordSegments(text: string, locale: string | null = null): WordSegment[] {
  const out: WordSegment[] = [];
  for (const s of segmenter(locale, 'word').segment(text)) {
    out.push({ start: s.index, end: s.index + s.segment.length, wordLike: s.isWordLike === true });
  }
  return out;
}

/**
 * True when cutting at `at` would separate two characters that join each
 * other: both sides are letters or marks of a joining script (or a tatweel
 * or ZWJ).
 */
export function joinsAcross(text: string, at: number): boolean {
  if (at <= 0 || at >= text.length) return false;
  const low = text.charCodeAt(at - 1);
  const start = low >= 0xdc00 && low <= 0xdfff && at >= 2 ? at - 2 : at - 1;
  const prev = String.fromCodePoint(text.codePointAt(start) ?? 0);
  const next = String.fromCodePoint(text.codePointAt(at) ?? 0);
  return isJoiningChar(prev) && isJoiningChar(next);
}

/** For each UTF-8 byte offset that starts a code point, its UTF-16 index; other offsets map to -1. */
export function utf8ToUtf16(text: string): Int32Array {
  const map = new Int32Array(utf8Length(text) + 1).fill(-1);
  let byte = 0;
  let i = 0;
  while (i < text.length) {
    const cp = text.codePointAt(i) ?? 0;
    map[byte] = i;
    byte += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    i += cp >= 0x10000 ? 2 : 1;
  }
  map[byte] = text.length;
  return map;
}

/** UTF-8 length of a string in bytes. */
export function utf8Length(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}
