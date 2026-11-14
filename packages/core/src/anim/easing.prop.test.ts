import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkProperty } from '../../test/property.ts';
import type { Easing } from '../ir/types.ts';
import { compileEasing, EASING_NAMES, isMonotoneEasing } from './easing.ts';

const unit = fc.double({ min: 0, max: 1, noNaN: true });

const anyEasing: fc.Arbitrary<Easing> = fc.oneof(
  fc.constantFrom(...EASING_NAMES),
  fc
    .tuple(unit, fc.double({ min: -2, max: 3, noNaN: true }), unit, fc.double({ min: -2, max: 3, noNaN: true }))
    .map(([x1, y1, x2, y2]): Easing => ({ name: 'cubic-bezier', points: [x1, y1, x2, y2] })),
  fc
    .tuple(fc.integer({ min: 1, max: 30 }), fc.constantFrom('start' as const, 'end' as const))
    .map(([count, position]): Easing => ({ name: 'steps', count, position })),
  fc
    .tuple(
      fc.constantFrom('back-in' as const, 'back-out' as const, 'back-in-out' as const),
      fc.double({ min: 0, max: 5, noNaN: true }),
    )
    .map(([name, overshoot]): Easing => ({ name, overshoot })),
  fc
    .tuple(
      fc.constantFrom('elastic-in' as const, 'elastic-out' as const, 'elastic-in-out' as const),
      fc.double({ min: 0.1, max: 3, noNaN: true }),
      fc.double({ min: 0.05, max: 1, noNaN: true }),
    )
    .map(([name, amplitude, period]): Easing => ({ name, amplitude, period })),
);

const monotoneEasing = anyEasing.filter(isMonotoneEasing);

describe('P6: easings', () => {
  it('satisfy f(0) = 0 and f(1) = 1 exactly', () => {
    checkProperty(
      fc.property(anyEasing, (easing) => {
        const f = compileEasing(easing);
        expect(f(0)).toBe(0);
        expect(f(1)).toBe(1);
      }),
    );
  });

  it('stay finite on 0..1', () => {
    checkProperty(
      fc.property(anyEasing, unit, (easing, u) => {
        expect(Number.isFinite(compileEasing(easing)(u))).toBe(true);
      }),
    );
  });

  it('monotone easings never decrease', () => {
    checkProperty(
      fc.property(monotoneEasing, unit, unit, (easing, a, b) => {
        const f = compileEasing(easing);
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        // Cubic-bezier inverts x(u) numerically (Newton, then 20 bisection steps), so allow its solver error.
        const tolerance = typeof easing === 'object' && easing.name === 'cubic-bezier' ? 1e-5 : 1e-12;
        expect(f(hi)).toBeGreaterThanOrEqual(f(lo) - tolerance);
      }),
    );
  });

  it('monotone easings stay within 0..1', () => {
    checkProperty(
      fc.property(monotoneEasing, unit, (easing, u) => {
        const v = compileEasing(easing)(u);
        expect(v).toBeGreaterThanOrEqual(-1e-12);
        expect(v).toBeLessThanOrEqual(1 + 1e-12);
      }),
    );
  });
});
