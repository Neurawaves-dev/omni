import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkProperty } from '../../../core/test/property.ts';
import { trimSpan } from './stroke.ts';

const unit = fc.double({ min: 0, max: 1, noNaN: true });
const offset = fc.double({ min: -1000, max: 1000, noNaN: true, noDefaultInfinity: true });

describe('trimSpan (property)', () => {
  it('keeps the visible length and stays inside [0, 1]', () => {
    checkProperty(
      fc.property(unit, unit, offset, (start, end, off) => {
        const span = trimSpan({ start, end, offset: off });
        const length = Math.abs(end - start);
        if (span.kind === 'none') {
          expect(length).toBe(0);
          return;
        }
        if (span.kind === 'all') {
          expect(length).toBeGreaterThanOrEqual(1);
          return;
        }
        expect(span.start).toBeGreaterThanOrEqual(0);
        expect(span.start).toBeLessThanOrEqual(1);
        expect(span.end).toBeGreaterThanOrEqual(0);
        expect(span.end).toBeLessThanOrEqual(1);
        const visible = span.wraps ? 1 - span.start + span.end : span.end - span.start;
        expect(Math.abs(visible - length)).toBeLessThan(1e-9);
      }),
    );
  });

  it('is periodic in the offset', () => {
    checkProperty(
      fc.property(
        unit,
        unit,
        fc.integer({ min: -50, max: 50 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (s, e, turns, off) => {
          const a = trimSpan({ start: s, end: e, offset: off });
          const b = trimSpan({ start: s, end: e, offset: off + turns });
          expect(b.kind).toBe(a.kind);
          if (a.kind === 'span' && b.kind === 'span') {
            const visibleA = a.wraps ? 1 - a.start + a.end : a.end - a.start;
            const visibleB = b.wraps ? 1 - b.start + b.end : b.end - b.start;
            expect(Math.abs(visibleA - visibleB)).toBeLessThan(1e-9);
          }
        },
      ),
    );
  });
});
