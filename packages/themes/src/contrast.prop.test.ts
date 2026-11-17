import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sampleInput } from '../test/fixtures.ts';
import { COLOR_ROLES, checkContrast, defineTheme, repairContrast, TEXT_ROLES, type ThemeInput } from './index.ts';

const oklch = fc.tuple(
  fc.double({ min: 0, max: 1, noNaN: true }),
  fc.double({ min: 0, max: 0.4, noNaN: true }),
  fc.double({ min: 0, max: 360, noNaN: true, maxExcluded: true }),
);

const caption = fc.record({
  color: fc.constantFrom(...TEXT_ROLES),
  highlight: fc.constantFrom(...TEXT_ROLES),
  background: fc.constantFrom('surface', 'bg', 'none'),
});

/** Any theme: every color role is an arbitrary OKLCH color, the caption names arbitrary roles. */
const themes = fc
  .record({ colors: fc.tuple(...COLOR_ROLES.map(() => oklch)), caption })
  .map(({ colors, caption: cap }) => {
    const input: ThemeInput = sampleInput();
    COLOR_ROLES.forEach((role, i) => {
      input.colors[role] = { oklch: colors[i] as [number, number, number] };
    });
    input.caption = cap as ThemeInput['caption'] & object;
    return defineTheme(input);
  });

describe('repairContrast properties', () => {
  it('always ends at a passing theme', () => {
    fc.assert(
      fc.property(themes, (theme) => {
        const result = repairContrast(theme);
        expect(result.report.pass).toBe(true);
        expect(checkContrast(result.theme).pass).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it('changes only lightness: chroma, hue and every other field stay as they were', () => {
    fc.assert(
      fc.property(themes, (theme) => {
        const { theme: fixed, changes } = repairContrast(theme);
        const moved = new Set(changes.map((c) => c.role));
        for (const role of COLOR_ROLES) {
          const before = theme.colors[role];
          const after = fixed.colors[role];
          expect(after.oklch[1]).toBe(before.oklch[1]);
          expect(after.oklch[2]).toBe(before.oklch[2]);
          if (!moved.has(role)) expect(after).toEqual(before);
        }
        // Only the text roles move, apart from the surface in the one case that needs it; the bg never does.
        for (const change of changes)
          expect(change.role === 'surface' || (TEXT_ROLES as readonly string[]).includes(change.role)).toBe(true);
        expect(moved.has('bg')).toBe(false);
        expect({ ...fixed, colors: undefined }).toEqual({ ...theme, colors: undefined });
      }),
      { numRuns: 300 },
    );
  });

  it('is idempotent and leaves a passing theme alone', () => {
    fc.assert(
      fc.property(themes, (theme) => {
        const once = repairContrast(theme).theme;
        const twice = repairContrast(once);
        expect(twice.changes).toEqual([]);
        expect(twice.theme).toBe(once);
      }),
      { numRuns: 100 },
    );
  });
});
