/**
 * P8: captions cover every word once, in order, without overlap, within
 * length and duration limits.
 */
import { withPurityGuard } from '@omni/core/test-utils';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkProperty } from '../../../core/test/property.ts';
import { captionWords } from '../../test/arbitraries.ts';
import { graphemeCount } from '../text/script-info.ts';
import { buildCaptions, CAPTION_LIMITS, type CaptionFormat } from './build.ts';

const EPS = 1e-9;

describe('P8: captions', () => {
  it('cover every word once, in order, without overlap, within the line, line-count and duration limits', () => {
    checkProperty(
      fc.property(
        captionWords,
        fc.constantFrom<CaptionFormat>('16:9', '9:16', '1:1'),
        fc.constantFrom(1, 2),
        (words, format, maxLines) => {
          const captions = withPurityGuard(() => buildCaptions(words, { format, maxLines }));
          const limit = CAPTION_LIMITS[format];
          // Every word once, in order (a word longer than a line may run across lines, never repeated).
          const shown = captions.flatMap((c) => c.lines.flatMap((l) => l.runs.map((r) => r.word)));
          const words1 = shown.filter((w, i) => i === 0 || w !== shown[i - 1]);
          expect(words1).toEqual(words.map((_, i) => i));
          for (const c of captions) {
            expect(c.lines.length).toBeGreaterThanOrEqual(1);
            expect(c.lines.length).toBeLessThanOrEqual(maxLines);
            for (const line of c.lines) expect(graphemeCount(line.text)).toBeLessThanOrEqual(limit);
            const duration = c.end - c.start;
            expect(duration).toBeGreaterThanOrEqual(0.8 - EPS);
            expect(duration).toBeLessThanOrEqual(6 + EPS);
          }
          for (let i = 1; i < captions.length; i++) {
            expect(captions[i]?.start).toBeGreaterThanOrEqual((captions[i - 1]?.end as number) - EPS);
          }
          // Each caption appears no later than its first word is spoken, unless the one before had to stay up.
          for (const [i, c] of captions.entries()) {
            const first = words[c.words[0] as number];
            if (i === 0) expect(c.start).toBe(first?.start);
            else expect(c.start).toBe(Math.max(first?.start as number, captions[i - 1]?.end as number));
          }
        },
      ),
    );
  });

  it('cuts words longer than a line at grapheme boundaries and keeps their pieces together', () => {
    checkProperty(
      fc.property(fc.integer({ min: 33, max: 120 }), (length) => {
        const long = 'كَ'.repeat(length);
        const captions = buildCaptions([{ text: long, start: 0, end: 2 }], { format: '9:16' });
        const text = captions.flatMap((c) => c.lines.flatMap((l) => l.runs.map((r) => r.text))).join('');
        expect(text).toBe(long);
        for (const c of captions) for (const l of c.lines) expect(graphemeCount(l.text)).toBeLessThanOrEqual(32);
      }),
    );
  });
});
