/**
 * Arabic text with its numbers written as words, for synthesis (T7c). A real
 * voice (T7b) reads digits well enough, but it times them badly: a digit
 * token gets no duration, and the words after it can come out up to 1.7 s
 * early, so a cue on a word after "٤" fires long before it is spoken. The
 * text sent to the voice therefore spells numbers, while the narration keeps
 * the written tokens for display and captions.
 *
 * Handled: integers and decimals in Western, Arabic-Indic and Eastern
 * Arabic-Indic digits, thousands separators, signs, percent (with or without
 * a space), currency signs, dates written 15/11/2026 or 2026-11-15, and
 * times written 10:30. Anything else that holds digits (2x, 15th, 3/4, mp3)
 * is left as written. Counting forms are used (ثلاثة, not the feminine ثلاث):
 * write the number as a word in the script where the counted noun needs the
 * other gender.
 *
 * `normalizeToken` runs a narration token through the same function, so the
 * words of the spoken text and the written token normalize to the same parts
 * and alignment maps every spoken word back to its written token.
 * Browser-safe.
 */

import { asciiDigits, primaryLanguage, spellNumber } from './numbers.ts';
import { cardinalAr } from './numbers-ar.ts';

/** Gregorian month names in Modern Standard Arabic as most Arabic-language media write them. */
export const AR_MONTHS = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
] as const;

const D = '[0-9\\u0660-\\u0669\\u06F0-\\u06F9]';
// A number alone, or after a one-letter prefix (و ف ب ل ك: "و٥" is "and 5"); never inside a word ("2x", "mp3").
const NUMBER = new RegExp(
  `(?<![\\p{L}\\p{N}])(?<pre>[وفبلك](?=[-\\u2212$€£]?${D}))?(?:(?<iy>${D}{4})-(?<im>${D}{2})-(?<id>${D}{2})|(?<sign>[-\\u2212])?(?<cur>[$€£])?(?<body>${D}+(?:[.,\\u066B\\u066C/:]${D}+)*)(?<pct>\\s?[%\\u066A])?(?<cur2>[$€£])?)(?![\\p{L}\\p{N}])`,
  'gu',
);
const DIRECTION = /(\[[^\]]*\])/u;

const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

function spellDate(day: number, month: number, year: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > daysIn(year, month)) return null;
  return `${cardinalAr(day)} ${AR_MONTHS[month - 1]} ${cardinalAr(year)}`;
}

/** The spoken form of the body of a number that holds "/" or ":" (a date or a time), else null. */
function spellComposite(body: string): string | null {
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(body);
  if (m !== null) return spellDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(body);
  if (m !== null) return spellDate(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2}):(\d{2})$/.exec(body);
  if (m !== null && Number(m[1]) <= 23 && Number(m[2]) <= 59) {
    const minutes = Number(m[2]);
    return minutes === 0 ? cardinalAr(Number(m[1])) : `${cardinalAr(Number(m[1]))} و${cardinalAr(minutes)}`;
  }
  return null;
}

type Groups = Partial<Record<'iy' | 'im' | 'id' | 'sign' | 'cur' | 'body' | 'pct' | 'cur2', string>>;

function spellOne(g: Groups): string | null {
  if (g.iy !== undefined) {
    const [year, month, day] = [g.iy, g.im, g.id].map((d) => Number(asciiDigits(d as string)));
    return spellDate(day as number, month as number, year as number);
  }
  const sign = g.sign === undefined ? '' : '-';
  const body = asciiDigits(g.body as string);
  const percent = g.pct === undefined ? '' : '%';
  const currency = `${g.cur ?? ''}${g.cur2 ?? ''}`;
  if (/[/:]/.test(body)) return sign === '' && percent === '' && currency === '' ? spellComposite(body) : null;
  return spellNumber(`${sign}${g.cur ?? ''}${body}${percent}${g.cur2 ?? ''}`, 'ar');
}

/**
 * `text` with its numbers written as Arabic words; voice directions in
 * square brackets and everything that is not a handled number stay as they
 * are.
 */
export function spellArabicNumbers(text: string): string {
  if (!/[0-9\u0660-\u0669\u06F0-\u06F9]/.test(text)) return text;
  return text
    .split(DIRECTION)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(NUMBER, (...args) => {
            const groups = args[args.length - 1] as Groups & { pre?: string };
            const spelled = spellOne(groups);
            return spelled === null ? (args[0] as string) : `${groups.pre ?? ''}${spelled}`;
          }),
    )
    .join('');
}

/**
 * The text to send a voice for narration in `lang`: Arabic gets its numbers
 * written as words, other languages are sent as written.
 */
export function spokenText(text: string, lang?: string): string {
  return primaryLanguage(lang) === 'ar' ? spellArabicNumbers(text) : text;
}
