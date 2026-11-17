/**
 * Token normalization for alignment and the word-list guard. Narration and
 * provider words go through the same steps, so they meet in one form:
 * - NFKC (presentation forms and ligatures to plain letters), lower case,
 *   then every combining mark removed: Latin accents, Arabic harakat and the
 *   superscript alef;
 * - Arabic: tatweel removed; alef variants (أ إ آ ٱ) to ا, ى to ي, ة to ه,
 *   hamza seats folded, and the two spellings of مئة made one;
 * - punctuation and symbols split a token (hyphens, apostrophes, slashes), so
 *   "forty-two" and "l'eau" become two parts each;
 * - numbers become their spoken words in the script's language, so "42" and
 *   "forty-two" (or "٤٢" and "اثنان وأربعون") normalize to the same parts.
 *   Arabic dates and times too ("15/11/2026", "10:30"), as in spoken-ar.ts.
 * Browser-safe.
 */
import { asciiDigits, numberLanguage, spellNumber, spellSymbol } from './numbers.ts';
import { spellArabicNumbers } from './spoken-ar.ts';

const ARABIC_FOLDS: Record<string, string> = {
  '\u0671': '\u0627', // ٱ alef wasla
  '\u0649': '\u064A', // ى alef maqsura
  '\u0629': '\u0647', // ة taa marbuta
  '\u06A9': '\u0643', // ک keheh
  '\u06CC': '\u064A', // ی Farsi yeh
  '\u06C1': '\u0647', // ہ heh goal
  '\u06D5': '\u0647', // ە ae
};
const ARABIC_FOLD_RE = /[\u0671\u0649\u0629\u06A9\u06CC\u06C1\u06D5]/g;
const MARKS = /\p{M}/gu;
const FORMAT = /[\p{Cf}\u0640]/gu;
const HUNDRED = /^(و?)((?:ثلاث|اربع|خمس|ست|سبع|ثماني?|تسع)?)ماي(ه|تان|تين)$/;

/**
 * Fold text for comparison: NFKC, lower case, no combining marks, no
 * tatweel or format characters, Arabic letter variants folded. Punctuation
 * and digits are kept.
 */
export function foldText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(MARKS, '')
    .replace(FORMAT, '')
    .replace(ARABIC_FOLD_RE, (c) => ARABIC_FOLDS[c] ?? c)
    .normalize('NFC');
}

/** One folded word part; Arabic hundreds spelled مائة or مئة give the same part. */
function foldPart(part: string): string {
  const folded = foldText(part);
  const m = HUNDRED.exec(folded);
  return m === null ? folded : `${m[1]}${m[2]}مي${m[3]}`;
}

const SEPARATOR = /[\p{P}\p{S}\s]/u;
const DIGIT = /\d/;
const CURRENCY = /[$€£]/;

/** Split a token into parts at punctuation, symbols and spaces, keeping what belongs to a number. */
function splitParts(token: string, lang: string): string[] {
  const out: string[] = [];
  let current = '';
  const flush = () => {
    if (current !== '') out.push(current);
    current = '';
  };
  for (let k = 0; k < token.length; k++) {
    const c = token[k] as string;
    if (!SEPARATOR.test(c)) {
      current += c;
      continue;
    }
    const prevDigit = DIGIT.test(token[k - 1] ?? '');
    const nextDigit = DIGIT.test(token[k + 1] ?? '');
    // A space inside a token comes from a no-break space (NFKC): a digit-group separator.
    const groupSpace = /[\u00A0\u202F\u2009 ]/.test(c) && prevDigit && nextDigit;
    if (((c === '.' || c === ',') && prevDigit && nextDigit) || groupSpace) {
      current += c;
      continue;
    }
    if (c === '%' && prevDigit) {
      current += c;
      continue;
    }
    if (CURRENCY.test(c) && (nextDigit || prevDigit)) {
      current += c;
      continue;
    }
    if (c === '-' && nextDigit && current === '' && out.length === 0) {
      current += c;
      continue;
    }
    flush();
    const symbol = spellSymbol(c, lang);
    if (symbol !== null) out.push(...symbol.split(' '));
  }
  flush();
  return out;
}

/** Words of a part that mixes letters and digits ("mp3", "4k"): letter runs folded, digit runs spoken. */
function mixedWords(part: string, lang: string): string[] {
  const out: string[] = [];
  for (const run of part.match(/\d+|\D+/g) ?? []) {
    if (DIGIT.test(run)) out.push(...(spellNumber(run, lang) ?? run).split(/[\s-]+/));
    else out.push(run);
  }
  return out;
}

/**
 * The normalized parts of one token (a narration word or a provider word),
 * in order. Empty for punctuation alone. `lang` is a BCP-47 tag; numbers use
 * English words unless it is French or Arabic.
 */
export function normalizeToken(token: string, lang?: string): string[] {
  const tag = numberLanguage(lang);
  const nfkc = token.normalize('NFKC');
  // Arabic numbers are spelled by the function that spells the text sent to the voice (spoken-ar.ts), so a
  // written token and the words spoken for it normalize to the same parts.
  const text = asciiDigits(tag === 'ar' ? spellArabicNumbers(nfkc) : nfkc);
  const out: string[] = [];
  const push = (words: string) => {
    for (const w of words.split(/[\s\-\u2010\u2011'\u2019]+/u)) {
      const folded = foldPart(w);
      if (folded !== '' && /[\p{L}\p{N}]/u.test(folded)) out.push(folded);
    }
  };
  for (const part of splitParts(text, tag)) {
    if (!DIGIT.test(part)) {
      push(part);
      continue;
    }
    const spoken = spellNumber(part, tag);
    if (spoken !== null) push(spoken);
    else for (const w of mixedWords(part, tag)) push(w);
  }
  return out;
}

/** Normalized parts of a whole text, token by token. */
export function normalizeText(text: string, lang?: string): string[] {
  return text.split(/\s+/u).flatMap((token) => (token === '' ? [] : normalizeToken(token, lang)));
}
