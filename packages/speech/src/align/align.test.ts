import { describe, expect, it } from 'vitest';
import { alignParts, alignWords, isNear, sanitizeTimes, type TimedWord } from './align.ts';

/** Provider words, 0.5 s apart, 0.4 s long. */
const timed = (...texts: string[]): TimedWord[] =>
  texts.map((text, i) => ({ text, start: i * 0.5, end: i * 0.5 + 0.4 }));

describe('Needleman-Wunsch alignment', () => {
  it('pairs equal parts and skips extra ones on either side', () => {
    expect([...alignParts(['a', 'b', 'c', 'd'], ['a', 'c', 'd'])]).toEqual([0, -1, 1, 2]);
    expect([...alignParts(['a', 'c'], ['a', 'x', 'c'])]).toEqual([0, 2]);
    expect([...alignParts([], ['a'])]).toEqual([]);
  });

  it('accepts near parts: plural, gender and case variants', () => {
    expect(isNear('vingt', 'vingts')).toBe(true);
    expect(isNear('ثلاث', 'ثلاثه')).toBe(true);
    expect(isNear('ab', 'ac')).toBe(false);
    expect(isNear('triangle', 'trianglle')).toBe(true);
    expect(isNear('cat', 'dog')).toBe(false);
  });

  it('times narration digits from provider number words, and the reverse', () => {
    const digits = alignWords(['We', 'have', '42', 'sides.'], timed('we', 'have', 'forty-two', 'sides'), {
      lang: 'en',
      duration: 2,
    });
    expect(digits.words.map((w) => [w.start, w.source])).toEqual([
      [0, 'exact'],
      [0.5, 'exact'],
      [1, 'exact'],
      [1.5, 'exact'],
    ]);
    const words = alignWords(['forty-two', 'sides'], timed('42', 'sides'), { lang: 'en', duration: 1 });
    expect(words.words.map((w) => w.start)).toEqual([0, 0.5]);
    expect(words.ratio).toBe(1);
  });

  it('spans a narration number spoken as several provider words', () => {
    const r = alignWords(['125', 'points'], timed('one', 'hundred', 'twenty-five', 'points'), { duration: 2 });
    expect(r.words[0]).toMatchObject({ start: 0, end: 1.4, source: 'exact' });
    expect(r.words[1]?.start).toBe(1.5);
  });

  it('aligns French and Arabic with their own number words and spelling variants', () => {
    const fr = alignWords(['Il', 'y', 'a', '71', 'côtés.'], timed('il', 'y', 'a', 'soixante-et-onze', 'cotes'), {
      lang: 'fr',
      duration: 3,
    });
    expect(fr.words.map((w) => w.start)).toEqual([0, 0.5, 1, 1.5, 2]);
    const ar = alignWords(['٤', 'تصنع', 'مُرَبَّعاً.'], timed('أربعة', 'تصنـــع', 'مربعا'), { lang: 'ar', duration: 2 });
    expect(ar.words.map((w) => [w.start, w.source])).toEqual([
      [0, 'exact'],
      [0.5, 'exact'],
      [1, 'exact'],
    ]);
    const hundreds = alignWords(['مائة', 'نقطة'], timed('مئة', 'نقطة'), { lang: 'ar', duration: 1 });
    expect(hundreds.matched).toBe(2);
  });

  it('interpolates words the provider skipped and keeps times monotone', () => {
    const r = alignWords(['one', 'two', 'three', 'four'], timed('one', 'four'), { duration: 2 });
    expect(r.words[1]?.source).toBe('interpolated');
    for (let i = 1; i < r.words.length; i++) {
      expect(r.words[i]?.start).toBeGreaterThanOrEqual(r.words[i - 1]?.start as number);
    }
    expect(r.words[0]?.start).toBe(0);
    expect(r.words[3]?.start).toBe(0.5);
    expect(r.matched).toBe(2);
    expect(r.ratio).toBe(0.5);
  });

  it('ignores directions and speaker tags the provider timed, and survives bad times', () => {
    const r = alignWords(
      ['hello', 'there'],
      [
        { text: '[whispers]', start: 0, end: 0.2 },
        { text: 'hello', start: Number.NaN, end: 0.6 },
        { text: '<|speaker:1|>', start: 0.6, end: 0.6 },
        { text: 'there', start: 0.7, end: 99 },
      ],
      { duration: 1.5 },
    );
    expect(r.words).toEqual([
      { start: 0, end: 0.6, source: 'exact' },
      { start: 0.7, end: 1.5, source: 'exact' },
    ]);
  });

  it('ends a provider word timed with no duration where the next one starts', () => {
    // Recorded real timings (T7b) give spelled-out numbers no duration: "1999" at 0.24 to 0.24, the next
    // word at 1.12, while the voice says "nineteen ninety-nine" in between.
    const r = alignWords(
      ['In', '1999', 'the', 'price'],
      [
        { text: 'In', start: 0.16, end: 0.24 },
        { text: '1999', start: 0.24, end: 0.24 },
        { text: 'the', start: 1.12, end: 1.12 },
        { text: 'price', start: 1.12, end: 1.44 },
      ],
      { lang: 'en', duration: 2 },
    );
    expect(r.words.map((w) => [w.start, w.end])).toEqual([
      [0.16, 0.24],
      [0.24, 1.12],
      [1.12, 1.12],
      [1.12, 1.44],
    ]);
    expect(sanitizeTimes([{ text: 'last', start: 1, end: 1 }], 3)).toEqual([{ text: 'last', start: 1, end: 1 }]);
  });

  it('aligns long inputs in a band', () => {
    const n = 2500;
    const letter = (k: number) => String.fromCharCode(97 + (k % 26));
    const narration = Array.from(
      { length: n },
      (_, i) => `w${letter(i)}${letter(Math.floor(i / 26))}${letter(Math.floor(i / 676))}`,
    );
    const provider = timed(...narration.filter((_, i) => i % 50 !== 7));
    const r = alignWords(narration, provider, { duration: n });
    expect(r.matched).toBe(provider.length);
    expect(r.words[8]?.start).toBe(3.5);
    expect(r.words[7]?.source).toBe('interpolated');
  });
});
