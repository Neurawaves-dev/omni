/** What the Themes page shows about each built-in theme is computed at build time from @omni/themes, not copied. */
import { BUILTIN_THEMES, checkContrast } from '@omni/themes';
import { describe, expect, it } from 'vitest';
import { themeReports } from '../scripts/ui-themes.ts';

describe('theme reports', () => {
  const reports = themeReports();

  it('has one for each of the ten built-in themes, in the themes package order', () => {
    expect(reports.map((r) => r.id)).toEqual(BUILTIN_THEMES.map((t) => t.id));
    expect(reports).toHaveLength(10);
  });

  it('carries the contrast results the theme package computes, pair by pair', () => {
    for (const report of reports) {
      const theme = BUILTIN_THEMES.find((t) => t.id === report.id);
      if (theme === undefined) throw new Error(report.id);
      const expected = checkContrast(theme).results;
      expect(report.contrast.map((r) => r.pair)).toEqual(expected.map((r) => r.id));
      expect(report.contrast).toHaveLength(16);
      for (const [i, r] of report.contrast.entries()) {
        expect(r.pass, `${report.id} ${r.pair}`).toBe(expected[i]?.pass);
        expect(Math.abs(r.ratio - (expected[i]?.ratio ?? 0)), `${report.id} ${r.pair}`).toBeLessThan(0.006);
        expect(r.min).toBe(expected[i]?.min);
      }
    }
  });

  it('says every built-in passes WCAG AA, and names its type and palette', () => {
    for (const report of reports) {
      expect(
        report.contrast.every((r) => r.pass),
        report.id,
      ).toBe(true);
      expect(report.fonts.length, report.id).toBeGreaterThan(0);
      expect(report.swatch.map((s) => s.role)).toEqual(['bg', 'surface', 'ink', 'muted', 'accent', 'accent2']);
      expect(
        report.swatch.every((s) => /^#[0-9a-f]{6}$/i.test(s.color)),
        report.id,
      ).toBe(true);
      expect(report.description.length, report.id).toBeGreaterThan(10);
    }
  });
});
