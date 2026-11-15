/**
 * Letters to phones for the fake voice. Each letter of a word (folded, so
 * accents and harakat are gone) maps to a vowel, approximant, nasal,
 * fricative or stop with formant targets; consonant clusters get a short
 * vowel between them, so Arabic written without short vowels still sounds
 * syllabic. Letters of other scripts map by code point. This is not phonetics:
 * it only has to sound speech-like and stay deterministic. Browser-safe.
 */
import { foldText } from '../text/normalize.ts';

export type PhoneKind = 'vowel' | 'schwa' | 'approx' | 'nasal' | 'fric' | 'stop';
export type Formants = [number, number, number];
export type Phone = { kind: PhoneKind; f: Formants; hiss: number };

const V = {
  a: [750, 1200, 2500],
  e: [480, 1900, 2600],
  i: [280, 2250, 2900],
  o: [450, 800, 2830],
  u: [350, 800, 2400],
  y: [300, 2100, 2700],
  schwa: [520, 1500, 2500],
  r: [350, 1100, 1700],
  l: [360, 1300, 2600],
  w: [300, 700, 2300],
  m: [250, 1100, 2300],
  n: [250, 1700, 2600],
} satisfies Record<string, Formants>;

const vowel = (f: Formants): Phone => ({ kind: 'vowel', f, hiss: 0 });
const approx = (f: Formants): Phone => ({ kind: 'approx', f, hiss: 0 });
const nasal = (f: Formants): Phone => ({ kind: 'nasal', f, hiss: 0 });
const fric = (hiss: number): Phone => ({ kind: 'fric', f: V.schwa, hiss });
const stop = (hiss: number): Phone => ({ kind: 'stop', f: V.schwa, hiss });

const TABLE: Record<string, Phone> = {
  a: vowel(V.a),
  e: vowel(V.e),
  i: vowel(V.i),
  o: vowel(V.o),
  u: vowel(V.u),
  y: vowel(V.y),
  w: approx(V.w),
  r: approx(V.r),
  l: approx(V.l),
  m: nasal(V.m),
  n: nasal(V.n),
  f: fric(3500),
  v: fric(3200),
  s: fric(4500),
  z: fric(4300),
  c: fric(4200),
  x: fric(4000),
  h: fric(1800),
  j: fric(2600),
  p: stop(1800),
  b: stop(1500),
  t: stop(3200),
  d: stop(2800),
  k: stop(2200),
  q: stop(2000),
  g: stop(1900),
  // Arabic (after folding: no harakat, ة as ه, ى as ي).
  ا: vowel(V.a),
  و: vowel(V.u),
  ي: vowel(V.i),
  ه: fric(1800),
  م: nasal(V.m),
  ن: nasal(V.n),
  ل: approx(V.l),
  ر: approx(V.r),
  ف: fric(3500),
  ث: fric(4200),
  ذ: fric(4000),
  س: fric(4500),
  ز: fric(4300),
  ص: fric(4300),
  ش: fric(3000),
  ض: fric(3800),
  ظ: fric(3900),
  ح: fric(1600),
  خ: fric(1400),
  ع: approx([600, 1300, 2500]),
  غ: fric(1300),
  ج: fric(2600),
  ب: stop(1500),
  ت: stop(3200),
  د: stop(2800),
  ط: stop(2600),
  ك: stop(2200),
  ق: stop(2000),
  ء: stop(2400),
};

const KINDS: PhoneKind[] = ['vowel', 'approx', 'nasal', 'fric', 'stop'];
const VOWELS: Formants[] = [V.a, V.e, V.i, V.o, V.u];

/** A phone for a letter outside the table, picked by its code point. */
function fallback(c: string): Phone {
  const code = c.codePointAt(0) ?? 0;
  const kind = KINDS[code % KINDS.length] as PhoneKind;
  const f = VOWELS[(code >> 3) % VOWELS.length] as Formants;
  if (kind === 'fric' || kind === 'stop') return { kind, f: V.schwa, hiss: 1500 + (code % 7) * 450 };
  return { kind, f, hiss: 0 };
}

const LETTER = /[\p{L}\p{N}]/u;
const isVocal = (p: Phone) => p.kind === 'vowel' || p.kind === 'schwa';

/** The phones of a word: letters only, a short vowel between two consonants, at least one vowel. */
export function wordPhones(word: string): Phone[] {
  const letters = Array.from(foldText(word)).filter((c) => LETTER.test(c));
  const phones: Phone[] = [];
  for (const c of letters) {
    const phone = TABLE[c] ?? fallback(c);
    const prev = phones[phones.length - 1];
    if (prev !== undefined && !isVocal(prev) && !isVocal(phone) && prev.kind !== 'approx' && phone.kind !== 'approx') {
      phones.push({ kind: 'schwa', f: V.schwa, hiss: 0 });
    }
    // Doubled letters are one longer sound.
    if (prev !== undefined && prev === phone && isVocal(phone)) continue;
    phones.push(phone);
  }
  if (!phones.some(isVocal)) phones.splice(Math.min(1, phones.length), 0, { kind: 'schwa', f: V.schwa, hiss: 0 });
  return phones;
}

/** Relative length of each phone kind inside a word. */
export const PHONE_WEIGHT: Record<PhoneKind, number> = {
  vowel: 1,
  schwa: 0.6,
  approx: 0.55,
  nasal: 0.5,
  fric: 0.6,
  stop: 0.45,
};

/** Seconds a word takes at speed 1: syllables and consonants, within 0.15 to 1.6 s. */
export function wordSeconds(phones: readonly Phone[]): number {
  const syllables = phones.filter(isVocal).length;
  const consonants = phones.length - syllables;
  return Math.min(1.6, Math.max(0.15, 0.09 + 0.13 * syllables + 0.03 * consonants));
}
