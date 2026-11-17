import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { AlignedWord } from '../align/align.ts';
import { fakeProvider } from '../fake/fake-provider.ts';
import type { SpeechProvider } from '../provider/types.ts';
import { narrate } from './narrate.ts';
import { narrationData } from './result.ts';
import { checkSnapOptions, pauseWords, snapWords } from './snap.ts';

const word = (start: number, end: number): AlignedWord => ({ start, end, source: 'exact' });
const TEXTS = ['Every', 'shape', 'starts.', 'Two', 'dots', 'draw,', 'a', 'line', 'now.', 'Done'];
const WORDS = [
  word(0, 0.2),
  word(0.2, 0.4),
  word(0.4, 0.6),
  word(1.0, 1.2),
  word(1.2, 1.4),
  word(1.4, 1.6),
  word(1.7, 1.8),
  word(1.8, 2.0),
  word(2.0, 2.2),
  word(3.0, 3.4),
];

describe('pauseWords', () => {
  it('lists the first word and the words after sentence or clause punctuation', () => {
    expect(pauseWords(TEXTS)).toEqual([0, 3, 6, 9]);
    expect(pauseWords([])).toEqual([]);
    expect(pauseWords(['مرحبا', 'بكم،', 'هنا.', 'نبدأ'])).toEqual([0, 2, 3]);
  });
});

describe('snapWords', () => {
  it('moves a word after a pause to its onset: later takes the words in between along, earlier keeps its end', () => {
    const out = snapWords(WORDS, TEXTS, [0.05, 1.25, 1.65, 3.0], 4, { maxShiftMs: 500 });
    expect(out[0]).toMatchObject({ start: 0.05, end: 0.2 });
    // Later: "Two" and "dots" (1.0 and 1.2) squeeze into 1.25 to the next word that starts after it, "draw" at 1.4.
    expect(out[3]?.start).toBeCloseTo(1.25, 9);
    expect(out[3]?.end).toBeCloseTo(1.25 + (0.2 * 0.15) / 0.4, 9);
    expect(out[4]?.start).toBeCloseTo(1.25 + (0.2 * 0.15) / 0.4, 9);
    expect(out[4]?.end).toBe(1.4);
    expect(out[5]).toEqual(WORDS[5]);
    // Earlier: "a" (1.7) moves to 1.65 and keeps its end; the word before it is cut back to the new start.
    expect(out[6]).toMatchObject({ start: 1.65, end: 1.8 });
    expect(out[5]?.end).toBeCloseTo(1.6, 9);
    expect(out[9]).toEqual(WORDS[9]);
    for (let i = 1; i < out.length; i++) {
      expect(out[i]?.start).toBeGreaterThanOrEqual(out[i - 1]?.start as number);
      expect(out[i]?.end).toBeGreaterThanOrEqual(out[i]?.start as number);
    }
  });

  it('cuts back the words before a word that moves earlier, and keeps a word with no length at its end', () => {
    const texts = ['كل', 'نقطة.', 'نقطتان', 'ترسمان'];
    const words = [word(0.08, 0.24), word(1.12, 1.68), word(2.24, 2.24), word(2.24, 2.72)];
    const out = snapWords(words, texts, [0.11, 1.67], 3, { maxShiftMs: 1000 });
    expect(out[1]).toMatchObject({ start: 1.12, end: 1.67 });
    expect(out[2]).toMatchObject({ start: 1.67, end: 2.24 });
    expect(out[3]).toEqual(words[3]);
    const cut = snapWords([word(0, 0.5), word(0.5, 1.5)], ['a.', 'b'], [0.1, 0.3], 2, { maxShiftMs: 1000 });
    expect(cut[0]).toMatchObject({ start: 0.1, end: 0.3 });
    expect(cut[1]).toMatchObject({ start: 0.3, end: 1.5 });
  });

  it('leaves words alone within the tolerance, beyond maxShiftMs, and when there is no onset', () => {
    expect(snapWords(WORDS, TEXTS, [0.01, 1.015, 1.69, 3.015], 4, { maxShiftMs: 500 })).toEqual(WORDS);
    expect(snapWords(WORDS, TEXTS, [0.85, 2.5], 4, { maxShiftMs: 100 })).toEqual(WORDS);
    expect(snapWords(WORDS, TEXTS, [], 4, { maxShiftMs: 500 })).toEqual(WORDS);
    const far = snapWords(WORDS, TEXTS, [1.3], 4, { maxShiftMs: 500, toleranceMs: 0 });
    expect(far[3]?.start).toBeCloseTo(1.3, 9);
    expect(snapWords(WORDS, TEXTS, [1.3], 4, { maxShiftMs: 250, toleranceMs: 0 })).toEqual(WORDS);
  });

  it('does not change its input, and gives the same words for the same input', () => {
    const before = JSON.stringify(WORDS);
    const a = snapWords(WORDS, TEXTS, [0.1, 1.3, 1.9], 4, { maxShiftMs: 500 });
    const b = snapWords(WORDS, TEXTS, [0.1, 1.3, 1.9], 4, { maxShiftMs: 500 });
    expect(JSON.stringify(WORDS)).toBe(before);
    expect(a).toEqual(b);
  });

  it('keeps the words inside the audio, and in order, when the shift would run past the end', () => {
    const out = snapWords(WORDS, TEXTS, [3.9], 3.5, { maxShiftMs: 1000 });
    for (const w of out) {
      expect(w.end).toBeLessThanOrEqual(3.5);
      expect(w.start).toBeGreaterThanOrEqual(0);
    }
  });

  it('validates its options', () => {
    for (const bad of [
      { maxShiftMs: 0 },
      { maxShiftMs: 6000 },
      { maxShiftMs: 'x' },
      { maxShiftMs: 50, toleranceMs: 80 },
    ]) {
      expect(() => checkSnapOptions(bad as never)).toThrow(/snapToOnsets/);
    }
    expect(() => checkSnapOptions(null as never)).toThrow(/object/);
    expect(checkSnapOptions({ maxShiftMs: 500 })).toEqual({ maxShift: 0.5, tolerance: 0.02 });
    expect(checkSnapOptions({ maxShiftMs: 10 })).toEqual({ maxShift: 0.01, tolerance: 0.01 });
  });

  it('property: times stay ordered and inside the audio, and no word moves farther than maxShiftMs', () => {
    const sequence = fc.array(fc.double({ min: 0.01, max: 0.4, noNaN: true }), { minLength: 1, maxLength: 24 });
    fc.assert(
      fc.property(
        sequence,
        fc.array(fc.double({ min: 0, max: 0.3, noNaN: true }), { minLength: 24, maxLength: 24 }),
        fc.array(fc.double({ min: 0, max: 20, noNaN: true }), { maxLength: 12 }),
        fc.integer({ min: 1, max: 3000 }),
        (lengths, gaps, onsetsRaw, maxShiftMs) => {
          let t = 0;
          const words: AlignedWord[] = [];
          const texts: string[] = [];
          lengths.forEach((len, i) => {
            t += gaps[i] as number;
            words.push(word(t, t + len));
            texts.push(i % 3 === 2 ? 'end.' : 'w');
            t += len;
          });
          const duration = t + 1;
          const onsets = [...new Set(onsetsRaw.map((v) => Math.min(v, duration)))].sort((a, b) => a - b);
          const out = snapWords(words, texts, onsets, duration, { maxShiftMs });
          expect(out).toHaveLength(words.length);
          out.forEach((w, i) => {
            expect(w.start).toBeGreaterThanOrEqual(0);
            expect(w.end).toBeLessThanOrEqual(duration + 1e-9);
            expect(w.end).toBeGreaterThanOrEqual(w.start);
            if (i > 0) {
              expect(w.start).toBeGreaterThanOrEqual((out[i - 1] as AlignedWord).start);
              expect(w.end).toBeGreaterThanOrEqual((out[i - 1] as AlignedWord).end);
            }
            expect(w.source).toBe('exact');
          });
          out.forEach((w, i) => {
            expect(Math.abs(w.start - (words[i] as AlignedWord).start)).toBeLessThanOrEqual(maxShiftMs / 1000 + 1e-9);
          });
          expect(snapWords(words, texts, onsets, duration, { maxShiftMs })).toEqual(out);
        },
      ),
      { numRuns: 300 },
    );
  });
});

/**
 * A provider whose word times are skewed by `seconds` after the first sentence of the narration, as a real voice
 * can be after a digit: the first request from its seventh word, every later request from its first.
 */
function skewed(provider: SpeechProvider, seconds: number): SpeechProvider {
  return {
    ...provider,
    synthesize: async (request) => {
      const s = await provider.synthesize(request);
      const first = request.text.startsWith('Every') ? 6 : 0;
      const by = (i: number) => (i >= first ? seconds : 0);
      return {
        ...s,
        words: s.words.map((w, i) => ({ ...w, start: Math.max(0, w.start + by(i)), end: Math.max(0, w.end + by(i)) })),
      };
    },
  };
}

const SCRIPT =
  '{show a}Every shape starts from a point. {show b}Two dots draw a line.{pause 0.3} {show c}Three make a triangle, {show d}four make a square.';
const RATE = 16_000;

describe('narrate with snapToOnsets', () => {
  it('is off by default, and changes nothing for a voice whose times are exact', async () => {
    const provider = fakeProvider({ sampleRate: RATE });
    const plain = await narrate(SCRIPT, { provider, lang: 'en' });
    const snapped = await narrate(SCRIPT, { provider, lang: 'en', snapToOnsets: { maxShiftMs: 2000 } });
    expect(narrationData(snapped)).toEqual(narrationData(plain));
  });

  it('brings cues back onto the sound when the provider times a sentence 0.4 s early or 0.3 s late', async () => {
    const base = fakeProvider({ sampleRate: RATE });
    const exact = await narrate(SCRIPT, { provider: base, lang: 'en' });
    const early = skewed(base, -0.4);
    const late = skewed(base, 0.3);
    for (const provider of [early, late]) {
      const off = await narrate(SCRIPT, { provider, lang: 'en' });
      expect(Math.abs((off.cues[1]?.start as number) - (exact.cues[1]?.start as number))).toBeGreaterThan(0.25);
      const on = await narrate(SCRIPT, { provider, lang: 'en', snapToOnsets: { maxShiftMs: 1000 } });
      for (const [i, cue] of on.cues.entries()) {
        expect(Math.abs(cue.start - (exact.cues[i]?.start as number))).toBeLessThan(0.012);
      }
      for (const [i, w] of on.words.entries()) {
        expect(w.end).toBeGreaterThanOrEqual(w.start);
        if (i > 0) expect(w.start).toBeGreaterThanOrEqual(on.words[i - 1]?.start as number);
      }
    }
  });

  it('leaves a word whose onset is farther than maxShiftMs where the provider put it', async () => {
    const base = fakeProvider({ sampleRate: RATE });
    const late = skewed(base, 0.3);
    const off = await narrate(SCRIPT, { provider: late, lang: 'en' });
    const on = await narrate(SCRIPT, { provider: late, lang: 'en', snapToOnsets: { maxShiftMs: 200 } });
    expect(narrationData(on).cues).toEqual(narrationData(off).cues);
  });

  it('gives the same narration for the same audio', async () => {
    const provider = skewed(fakeProvider({ sampleRate: RATE }), -0.4);
    const a = await narrate(SCRIPT, { provider, lang: 'en', snapToOnsets: { maxShiftMs: 1000 } });
    const b = await narrate(SCRIPT, { provider, lang: 'en', snapToOnsets: { maxShiftMs: 1000 } });
    expect(narrationData(a)).toEqual(narrationData(b));
  });

  it('rejects bad options before it sends anything', async () => {
    const provider = fakeProvider({ sampleRate: RATE });
    await expect(narrate(SCRIPT, { provider, snapToOnsets: { maxShiftMs: -5 } })).rejects.toMatchObject({
      code: 'OMNI_SPEECH_BAD_OPTIONS',
    });
  });
});
