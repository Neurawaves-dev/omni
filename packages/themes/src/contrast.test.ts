import { OmniError } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { sampleInput } from '../test/fixtures.ts';
import {
  assertContrast,
  checkContrast,
  contrastPairs,
  contrastRatio,
  defineTheme,
  oklchToHex,
  relativeLuminance,
  repairContrast,
} from './index.ts';

describe('contrastRatio', () => {
  it('matches the WCAG reference values', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(relativeLuminance('#ff0000')).toBeCloseTo(0.2126, 4);
  });

  it('is symmetric', () => {
    expect(contrastRatio('#336699', '#f0e0d0')).toBe(contrastRatio('#f0e0d0', '#336699'));
  });
});

describe('checkContrast', () => {
  it('passes a theme whose text colors are readable', () => {
    const report = checkContrast(defineTheme(sampleInput()));
    expect(report.failures).toEqual([]);
    expect(report.pass).toBe(true);
  });

  it('lists every pair with its ratio, and holds body text to 4.5 and large text to 3', () => {
    const theme = defineTheme(sampleInput());
    const pairs = contrastPairs(theme);
    expect(pairs.find((p) => p.id === 'ink/bg')?.min).toBe(4.5);
    expect(pairs.find((p) => p.id === 'muted/surface')?.min).toBe(4.5);
    expect(pairs.find((p) => p.id === 'accent/bg')?.min).toBe(3);
    expect(pairs.find((p) => p.id === 'caption.text/surface')?.min).toBe(4.5);
    expect(pairs.find((p) => p.id === 'caption.highlight/surface')?.min).toBe(3);
    expect(pairs.length).toBe(16);
  });

  it('reports the failing pairs', () => {
    const input = sampleInput();
    input.colors.muted = '#3a4455';
    input.colors.accent = '#1a2230';
    const report = checkContrast(defineTheme(input));
    expect(report.pass).toBe(false);
    const ids = report.failures.map((f) => f.id);
    expect(ids).toContain('muted/bg');
    expect(ids).toContain('accent/surface');
    for (const f of report.failures) expect(f.ratio).toBeLessThan(f.min);
  });

  it('assertContrast throws OMNI_THEME_CONTRAST with the failures', () => {
    const input = sampleInput();
    input.colors.ink = '#20283a';
    const theme = defineTheme(input);
    expect(() => assertContrast(theme)).toThrow(OmniError);
    try {
      assertContrast(theme);
    } catch (error) {
      expect((error as OmniError).code).toBe('OMNI_THEME_CONTRAST');
      expect((error as OmniError).details?.failures).toBeInstanceOf(Array);
    }
    expect(() => defineTheme(input, { aa: true })).toThrow(/WCAG AA/);
    expect(() => defineTheme(sampleInput(), { aa: true })).not.toThrow();
  });
});

describe('repairContrast', () => {
  it('returns a passing theme unchanged', () => {
    const theme = defineTheme(sampleInput());
    const result = repairContrast(theme);
    expect(result.theme).toBe(theme);
    expect(result.changes).toEqual([]);
  });

  it('moves only the lightness of the failing text roles, the least that passes', () => {
    const input = sampleInput();
    input.colors.muted = { oklch: [0.35, 0.03, 260] };
    input.colors.accent = { oklch: [0.25, 0.13, 210] };
    const theme = defineTheme(input);
    const { theme: fixed, changes, report } = repairContrast(theme);
    expect(report.pass).toBe(true);
    expect(changes.map((c) => c.role).sort()).toEqual(['accent', 'muted']);
    for (const role of ['muted', 'accent'] as const) {
      expect(fixed.colors[role].oklch[1]).toBe(theme.colors[role].oklch[1]);
      expect(fixed.colors[role].oklch[2]).toBe(theme.colors[role].oklch[2]);
      expect(fixed.colors[role].oklch[0]).toBeGreaterThan(theme.colors[role].oklch[0]);
      expect(fixed.colors[role].srgb).toBe(oklchToHex(...fixed.colors[role].oklch));
    }
    expect(fixed.colors.bg).toEqual(theme.colors.bg);
    expect(fixed.colors.ink).toEqual(theme.colors.ink);
    // The least move: a hair less lightness fails.
    const muted = fixed.colors.muted.oklch;
    const below = oklchToHex(muted[0] - 0.0005, muted[1], muted[2]);
    expect(
      Math.min(contrastRatio(below, fixed.colors.bg.srgb), contrastRatio(below, fixed.colors.surface.srgb)),
    ).toBeLessThan(4.5);
  });

  it('darkens a color on a light theme and lightens it on a dark one', () => {
    const light = sampleInput();
    light.mode = 'light';
    light.colors.bg = '#fafaf7';
    light.colors.surface = '#f0efe9';
    light.colors.ink = '#1b1b1b';
    light.colors.muted = { oklch: [0.85, 0.02, 80] };
    const fixedLight = repairContrast(defineTheme(light)).theme;
    expect(fixedLight.colors.muted.oklch[0]).toBeLessThan(0.85);
    const dark = repairContrast(
      defineTheme({ ...sampleInput(), colors: { ...sampleInput().colors, muted: { oklch: [0.2, 0.02, 80] } } }),
    );
    expect(dark.theme.colors.muted.oklch[0]).toBeGreaterThan(0.2);
  });

  it('repairs a theme whose bg and surface are too far apart for one color to read on both', () => {
    const input = sampleInput();
    input.colors.bg = '#050505';
    input.colors.surface = '#f5f5f5';
    const theme = defineTheme(input);
    const result = repairContrast(theme);
    expect(result.report.pass).toBe(true);
    expect(result.changes.some((c) => c.role === 'surface')).toBe(true);
    expect(result.theme.colors.bg).toEqual(theme.colors.bg);
  });
});
