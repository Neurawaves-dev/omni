import { describe, expect, it } from 'vitest';
import { foldText, normalizeToken } from './normalize.ts';
import { spellNumber } from './numbers.ts';
import { cardinalAr } from './numbers-ar.ts';
import { cardinalEn, ordinalEn, yearEn } from './numbers-en.ts';
import { cardinalFr, ordinalFr } from './numbers-fr.ts';
import { graphemeCount, textDirection } from './script-info.ts';
import { splitTokens, textWords } from './tokens.ts';

describe('English numbers', () => {
  it('spells cardinals, years, ordinals and decimals', () => {
    expect(cardinalEn(0)).toBe('zero');
    expect(cardinalEn(42)).toBe('forty-two');
    expect(cardinalEn(105)).toBe('one hundred five');
    expect(cardinalEn(1_234_567)).toBe('one million two hundred thirty-four thousand five hundred sixty-seven');
    expect(yearEn(1990)).toBe('nineteen ninety');
    expect(yearEn(1905)).toBe('nineteen oh five');
    expect(yearEn(2024)).toBe('twenty twenty-four');
    expect(yearEn(2005)).toBeNull();
    expect(ordinalEn(1)).toBe('first');
    expect(ordinalEn(22)).toBe('twenty-second');
    expect(ordinalEn(40)).toBe('fortieth');
    expect(spellNumber('3.14', 'en')).toBe('three point one four');
    expect(spellNumber('1,000,000', 'en')).toBe('one million');
    expect(spellNumber('-7', 'en')).toBe('minus seven');
    expect(spellNumber('50%', 'en')).toBe('fifty percent');
    expect(spellNumber('$1', 'en')).toBe('one dollar');
    expect(spellNumber('21st', 'en')).toBe('twenty-first');
    expect(spellNumber('1990', 'en')).toBe('nineteen ninety');
    expect(spellNumber('word', 'en')).toBeNull();
  });
});

describe('French numbers', () => {
  it('spells cardinals with et, plural vingts and cents, and invariable mille', () => {
    expect(cardinalFr(21)).toBe('vingt-et-un');
    expect(cardinalFr(71)).toBe('soixante-et-onze');
    expect(cardinalFr(77)).toBe('soixante-dix-sept');
    expect(cardinalFr(80)).toBe('quatre-vingts');
    expect(cardinalFr(81)).toBe('quatre-vingt-un');
    expect(cardinalFr(99)).toBe('quatre-vingt-dix-neuf');
    expect(cardinalFr(200)).toBe('deux cents');
    expect(cardinalFr(201)).toBe('deux cent un');
    expect(cardinalFr(1000)).toBe('mille');
    expect(cardinalFr(80_000)).toBe('quatre-vingt mille');
    expect(cardinalFr(200_000_000)).toBe('deux cents millions');
    expect(ordinalFr(1)).toBe('premier');
    expect(ordinalFr(1, true)).toBe('première');
    expect(ordinalFr(4)).toBe('quatrième');
    expect(ordinalFr(9)).toBe('neuvième');
    expect(ordinalFr(21)).toBe('vingt-et-unième');
    expect(spellNumber('3,05', 'fr')).toBe('trois virgule zéro cinq');
    expect(spellNumber('1\u202F234', 'fr')).toBe('mille deux cent trente-quatre');
    expect(spellNumber('2e', 'fr')).toBe('deuxième');
    expect(spellNumber('1re', 'fr')).toBe('première');
    expect(spellNumber('25%', 'fr')).toBe('vingt-cinq pour cent');
  });
});

describe('Arabic numbers', () => {
  it('spells cardinals in counting form with Arabic-Indic digits too', () => {
    expect(cardinalAr(3)).toBe('ثلاثة');
    expect(cardinalAr(11)).toBe('أحد عشر');
    expect(cardinalAr(25)).toBe('خمسة وعشرون');
    expect(cardinalAr(125)).toBe('مئة وخمسة وعشرون');
    expect(cardinalAr(2000)).toBe('ألفان');
    expect(cardinalAr(3000)).toBe('ثلاثة آلاف');
    expect(spellNumber('٤', 'ar')).toBe('أربعة');
    expect(spellNumber('۱۲', 'ar')).toBe('اثنا عشر');
    expect(spellNumber('٣٫٥', 'ar')).toBe('ثلاثة فاصلة خمسة');
    // The Arabic percent sign (U+066A), as in recorded Arabic narration (T7b).
    expect(spellNumber('٣٫٥٪', 'ar')).toBe('ثلاثة فاصلة خمسة بالمئة');
    expect(normalizeToken('٥٠٪', 'ar')).toEqual(normalizeToken('50%', 'ar'));
  });
});

describe('normalization', () => {
  it('folds case, punctuation, accents and splits at hyphens and apostrophes', () => {
    expect(normalizeToken('Triangle,', 'en')).toEqual(['triangle']);
    expect(normalizeToken('«Café»', 'fr')).toEqual(['cafe']);
    expect(normalizeToken('l’eau', 'fr')).toEqual(['l', 'eau']);
    expect(normalizeToken('state-of-the-art', 'en')).toEqual(['state', 'of', 'the', 'art']);
    expect(normalizeToken('—', 'en')).toEqual([]);
    expect(normalizeToken('C++', 'en')).toEqual(['c', 'plus', 'plus']);
    expect(normalizeToken('mp3', 'en')).toEqual(['mp', 'three']);
  });

  it('makes digits and number words meet, in both directions and every language', () => {
    expect(normalizeToken('42', 'en')).toEqual(normalizeToken('forty-two', 'en'));
    expect(normalizeToken('42', 'fr')).toEqual(normalizeToken('quarante-deux', 'fr'));
    expect(normalizeToken('71', 'fr')).toEqual(['soixante', 'et', 'onze']);
    expect(normalizeToken('٤٢', 'ar')).toEqual([...normalizeToken('اثنان', 'ar'), ...normalizeToken('وأربعون', 'ar')]);
    expect(normalizeToken('42', 'ar')).toEqual(normalizeToken('٤٢', 'ar'));
    expect(normalizeToken('1\u202F234', 'fr')).toEqual(['mille', 'deux', 'cent', 'trente', 'quatre']);
  });

  it('folds Arabic diacritics, tatweel, alef variants and the two spellings of مئة', () => {
    expect(normalizeToken('المُثَلَّث', 'ar')).toEqual(normalizeToken('المثلث', 'ar'));
    expect(normalizeToken('كــتـاب', 'ar')).toEqual(['كتاب']);
    for (const variant of ['أحمد', 'إحمد', 'آحمد', 'ٱحمد']) expect(normalizeToken(variant, 'ar')).toEqual(['احمد']);
    expect(normalizeToken('مدرسة', 'ar')).toEqual(['مدرسه']);
    expect(normalizeToken('على', 'ar')).toEqual(['علي']);
    expect(normalizeToken('مائة', 'ar')).toEqual(normalizeToken('مئة', 'ar'));
    expect(normalizeToken('ثلاثمائة', 'ar')).toEqual(normalizeToken('ثلاثمئة', 'ar'));
    expect(normalizeToken('ﻻ', 'ar')).toEqual(['لا']);
    expect(foldText('ﷲ')).toBe('الله');
  });
});

describe('tokens and script facts', () => {
  it('splits words, attaches punctuation tokens, and keeps French digit groups together', () => {
    expect(textWords('— Hello — world …').map((w) => w.text)).toEqual(['— Hello —', 'world …']);
    expect(splitTokens('1\u202F234 personnes').map((t) => t.text)).toEqual(['1\u202F234', 'personnes']);
    expect(splitTokens('1\u00A02 3').map((t) => t.text)).toEqual(['1', '2', '3']);
  });

  it('counts graphemes and finds the base direction', () => {
    expect(graphemeCount('مُثَلَّث')).toBe(4);
    expect(graphemeCount('👩‍👩‍👧')).toBe(1);
    expect(textDirection('٤ نقاط')).toBe('rtl');
    expect(textDirection('42 Omni مرحبا')).toBe('ltr');
  });
});
