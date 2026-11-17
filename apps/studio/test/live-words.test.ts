/** Which word is being spoken: the sentence's voice times, the fallback pace, and the tracking provider. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addedText, type SpokenUnit, splitWords, trackWords, wordAt } from '../browser/live/words.ts';

const voice = (n: number, step = 0.3) =>
  Array.from({ length: n }, (_, i) => ({ s: i * step, e: i * step + step * 0.8 }));

describe('wordAt', () => {
  const units: SpokenUnit[] = [
    { start: 1, offset: 0, count: 4, voice: voice(4) },
    { start: 3, offset: 4, count: 3, voice: voice(3, 0.5) },
  ];

  it('is -1 before anything plays and follows the voice times inside a sentence', () => {
    expect(wordAt(units, 0.5)).toBe(-1);
    expect(wordAt(units, 1)).toBe(0);
    expect(wordAt(units, 1.35)).toBe(1);
    expect(wordAt(units, 1.95)).toBe(3);
  });

  it('continues into the next sentence by the words already shown, and stays on the last word', () => {
    expect(wordAt(units, 3.05)).toBe(4);
    expect(wordAt(units, 4.2)).toBe(6);
    expect(wordAt(units, 99)).toBe(6);
  });

  it('spreads the voice over the transcript when they split words differently', () => {
    const odd: SpokenUnit[] = [{ start: 0, offset: 2, count: 6, voice: voice(3, 1) }];
    expect(wordAt(odd, 0)).toBe(2);
    expect(wordAt(odd, 1.1)).toBe(4);
    expect(wordAt(odd, 2.5)).toBe(6);
  });

  it('falls back to an even pace when the voice gave no times, and never passes the last word', () => {
    const plain: SpokenUnit[] = [{ start: 0, offset: 0, count: 5, voice: null }];
    expect(wordAt(plain, 0)).toBe(0);
    expect(wordAt(plain, 0.8)).toBe(2);
    expect(wordAt(plain, 60)).toBe(4);
  });

  it('never moves backwards as time passes (200 runs)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({ gap: fc.double({ min: 0.1, max: 3, noNaN: true }), count: fc.integer({ min: 1, max: 12 }) }),
          {
            minLength: 1,
            maxLength: 6,
          },
        ),
        fc.array(fc.double({ min: 0, max: 40, noNaN: true }), { minLength: 2, maxLength: 30 }),
        (sentences, times) => {
          let start = 0;
          let offset = 0;
          const built: SpokenUnit[] = sentences.map((s) => {
            start += s.gap + s.count * 0.3;
            const unit: SpokenUnit = { start, offset, count: s.count, voice: voice(s.count) };
            offset += s.count;
            return unit;
          });
          const sorted = [...times].sort((a, b) => a - b);
          const indexes = sorted.map((t) => wordAt(built, t));
          for (let i = 1; i < indexes.length; i++)
            expect(indexes[i] as number).toBeGreaterThanOrEqual(indexes[i - 1] as number);
          expect(Math.max(...indexes)).toBeLessThan(offset);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('transcript helpers', () => {
  it('splits words on white space, in Arabic too', () => {
    expect(splitWords('  Half of  the base ')).toEqual(['Half', 'of', 'the', 'base']);
    expect(splitWords('نصف القاعدة\nفي الارتفاع')).toEqual(['نصف', 'القاعدة', 'في', 'الارتفاع']);
  });

  it('finds the sentence a transcript grew by', () => {
    expect(addedText('', 'Every triangle has three sides.')).toBe('Every triangle has three sides.');
    expect(addedText('One. ', 'One. Two.')).toBe('Two.');
    expect(addedText('One. Two.', 'Three.')).toBe('Three.');
  });
});

describe('trackWords', () => {
  const fake = (delays: number[]) => {
    let n = 0;
    return {
      id: 'fake',
      capabilities: { directions: false, maxTextBytes: 2000, speed: { min: 0.5, max: 2 } },
      async synthesize(request: { text: string }) {
        const delay = delays[n++] ?? 0;
        await new Promise((r) => setTimeout(r, delay));
        const words = request.text.split(' ').map((text, i) => ({ text, start: i * 0.3, end: i * 0.3 + 0.2 }));
        return { bytes: new Uint8Array(0), meta: { timing: 'exact' }, words };
      },
    };
  };

  it('keeps each sentence’s word times even when answers arrive out of order', async () => {
    const tracker = trackWords(fake([30, 0]) as never);
    await Promise.all([
      tracker.provider.synthesize({ text: 'one two three' } as never),
      tracker.provider.synthesize({ text: 'four five' } as never),
    ]);
    expect(tracker.take('One two three.')?.length).toBe(3);
    expect(tracker.take('Four five.')?.length).toBe(2);
    expect(tracker.take('Nothing left')).toBeNull();
  });

  it('hands out the oldest sentence when texts differ (numbers spoken as words)', async () => {
    const tracker = trackWords(fake([0]) as never);
    await tracker.provider.synthesize({ text: 'ثلاثة أضلاع' } as never);
    expect(tracker.take('3 أضلاع')?.length).toBe(2);
  });
});
