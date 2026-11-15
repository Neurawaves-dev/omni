/**
 * Numbers to their spoken form, per language: "42" is "forty-two" in
 * English, "quarante-deux" in French and "اثنان وأربعون" in Arabic. Handles
 * signs, thousands separators, decimals, percent, currency signs, English and
 * French ordinals (2nd, 2e) and English years, with ASCII, Arabic-Indic or
 * Eastern Arabic-Indic digits. Browser-safe.
 */
import { AR_WORDS, cardinalAr, decimalsAr } from './numbers-ar.ts';
import { cardinalEn, decimalsEn, EN_WORDS, ordinalEn, yearEn } from './numbers-en.ts';
import { cardinalFr, decimalsFr, FR_WORDS, ordinalFr } from './numbers-fr.ts';

/** Languages with their own number words and normalization rules. Others use English rules. */
export const NUMBER_LANGUAGES = ['en', 'fr', 'ar'] as const;
export type NumberLanguage = (typeof NUMBER_LANGUAGES)[number];

/** The primary subtag of a BCP-47 tag, lower case ("fr-CA" is "fr"). */
export function primaryLanguage(tag: string | undefined): string {
  return (tag ?? 'en').split(/[-_]/)[0]?.toLowerCase() || 'en';
}

/** The number rules for a language tag. */
export function numberLanguage(tag: string | undefined): NumberLanguage {
  const primary = primaryLanguage(tag);
  return (NUMBER_LANGUAGES as readonly string[]).includes(primary) ? (primary as NumberLanguage) : 'en';
}

/** Map Arabic-Indic and Eastern Arabic-Indic digits, separators and the Arabic percent sign to ASCII. */
export function asciiDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9\u066A\u066B\u066C\u2212]/g, (c) => {
    const code = c.charCodeAt(0);
    if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660);
    if (code >= 0x06f0 && code <= 0x06f9) return String(code - 0x06f0);
    if (c === '\u066A') return '%';
    if (c === '\u066B') return '.';
    if (c === '\u066C') return ',';
    return '-';
  });
}

const LIMIT = 1e15;

const RULES = {
  en: { cardinal: cardinalEn, decimals: decimalsEn, words: EN_WORDS },
  fr: { cardinal: cardinalFr, decimals: decimalsFr, words: FR_WORDS },
  ar: { cardinal: cardinalAr, decimals: decimalsAr, words: AR_WORDS },
} as const;

const DIGITS_ONLY = /^\d+$/;

/** Split "1,234.5" (English) or "1 234,5" (French) into integer digits and decimal digits, or null. */
function splitNumber(body: string, lang: NumberLanguage): { int: string; dec: string | null } | null {
  if (lang === 'fr') {
    let m = /^(\d{1,3}(?:[.\u00A0\u202F\u2009 ]\d{3})+)(?:,(\d+))?$/.exec(body);
    if (m !== null) return { int: (m[1] as string).replace(/\D/g, ''), dec: m[2] ?? null };
    m = /^(\d+)(?:[,.](\d+))?$/.exec(body);
    if (m !== null) return { int: m[1] as string, dec: m[2] ?? null };
    return null;
  }
  let m = /^(\d{1,3}(?:,\d{3})+)(?:\.(\d+))?$/.exec(body);
  if (m !== null) return { int: (m[1] as string).replace(/,/g, ''), dec: m[2] ?? null };
  m = /^(\d*)\.(\d+)$/.exec(body);
  if (m !== null) return { int: m[1] as string, dec: m[2] as string };
  if (DIGITS_ONLY.test(body)) return { int: body, dec: null };
  return null;
}

function integerWords(digits: string, lang: NumberLanguage): string {
  const value = Number(digits);
  if (digits.length > 15 || value >= LIMIT) {
    // Too long to be read as a number (an ID or a phone number): read the digits.
    return Array.from(digits, (d) => RULES[lang].cardinal(Number(d))).join(' ');
  }
  return RULES[lang].cardinal(value);
}

const EN_ORDINAL = /^(\d+)(st|nd|rd|th)$/i;
const FR_ORDINAL = /^(\d+)(er|re|ère|ere|e|ème|eme|nd|nde)$/i;

/**
 * The spoken form of a number token (without surrounding punctuation), or
 * null when the token is not a number: "3.14" is "three point one four",
 * "50%" is "fifty percent", "$5" is "five dollars", "2nd" is "second".
 */
export function spellNumber(token: string, langTag?: string): string | null {
  const lang = numberLanguage(langTag);
  let body = asciiDigits(token.normalize('NFKC'));
  if (!/\d/.test(body)) return null;
  const words = RULES[lang].words;
  if (lang === 'en') {
    const m = EN_ORDINAL.exec(body);
    if (m !== null && (m[1] as string).length <= 15) return ordinalEn(Number(m[1]));
  }
  if (lang === 'fr') {
    const m = FR_ORDINAL.exec(body);
    if (m !== null && (m[1] as string).length <= 15) {
      const suffix = (m[2] as string).toLowerCase();
      return ordinalFr(Number(m[1]), suffix === 're' || suffix === 'ère' || suffix === 'ere' || suffix === 'nde');
    }
  }
  let negative = false;
  if (body.startsWith('-')) {
    negative = true;
    body = body.slice(1);
  }
  let currency: '$' | '€' | '£' | null = null;
  const lead = /^[$€£]/.exec(body);
  if (lead !== null) {
    currency = lead[0] as '$' | '€' | '£';
    body = body.slice(1);
  }
  let percent = false;
  if (body.endsWith('%')) {
    percent = true;
    body = body.slice(0, -1);
  }
  const tail = /[$€£]$/.exec(body);
  if (tail !== null && currency === null) {
    currency = tail[0] as '$' | '€' | '£';
    body = body.slice(0, -1);
  }
  const parts = splitNumber(body, lang);
  if (parts === null) return null;
  const isYear =
    lang === 'en' && !negative && currency === null && !percent && parts.dec === null && /^\d{4}$/.test(body);
  const year = isYear ? yearEn(Number(parts.int)) : null;
  let spoken = year ?? (parts.int === '' ? '' : integerWords(parts.int, lang));
  if (parts.dec !== null) spoken = `${spoken} ${RULES[lang].decimals(parts.dec)}`.trim();
  if (negative) spoken = `${words.minus} ${spoken}`;
  if (percent) spoken = `${spoken} ${words.percent}`;
  if (currency !== null) {
    const [one, many] = words.currency[currency];
    spoken = `${spoken} ${parts.dec === null && parts.int === '1' ? one : many}`;
  }
  return spoken;
}

/** Spoken words for symbols that stand alone: "&" is "and", "%" is "percent". */
export function spellSymbol(token: string, langTag?: string): string | null {
  const words = RULES[numberLanguage(langTag)].words;
  switch (token) {
    case '&':
      return words.and;
    case '%':
      return words.percent;
    case '+':
      return words.plus;
    case '=':
      return words.equals;
    case '°':
      return words.degrees;
    default:
      return null;
  }
}
