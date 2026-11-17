import { checkPalette, SOUND_ROLES } from '@omni/audio';
import type { OmniError } from '@omni/core';
import { listFonts } from '@omni/text';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_THEME_IDS,
  BUILTIN_THEMES,
  checkContrast,
  defineTheme,
  getTheme,
  oklchToHex,
  relativeLuminance,
  soundPalette,
  type Theme,
  themeTokens,
  validateTheme,
} from '../index.ts';
import { oklabDistance } from '../oklch.ts';

const LISTED = [
  'terminal',
  'clay',
  'swiss',
  'blueprint',
  'chalk',
  'noir',
  'newsroom',
  'playful',
  'scientific',
  'paper',
];

describe('built-in themes', () => {
  it('are the ten the requirements list, registered under their ids', () => {
    expect(BUILTIN_THEME_IDS).toEqual(LISTED);
    for (const id of LISTED) expect(getTheme(id).id).toBe(id);
  });

  it.each(LISTED)('%s validates, passes WCAG AA on every pair, and survives a round trip', (id) => {
    const theme = getTheme(id);
    expect(validateTheme(theme).ok).toBe(true);
    const report = checkContrast(theme);
    expect(report.failures).toEqual([]);
    expect(report.pass).toBe(true);
    expect(defineTheme(theme)).toEqual(theme);
    expect(oklchToHex(...theme.colors.bg.oklch)).toBe(theme.colors.bg.srgb);
  });

  it.each(LISTED)('%s uses bundled fonts and a valid sound palette', (id) => {
    const theme = getTheme(id);
    const bundled = new Set(listFonts().map((f) => f.name));
    for (const family of Object.values(theme.type.families)) expect(bundled.has(family), family).toBe(true);
    const issues: OmniError[] = [];
    checkPalette(soundPalette(theme), issues);
    expect(issues).toEqual([]);
    expect(Object.keys(theme.sound.sounds).length).toBeGreaterThanOrEqual(5);
    for (const role of Object.keys(theme.sound.sounds)) expect(SOUND_ROLES as readonly string[]).toContain(role);
  });

  it.each(LISTED)('%s has grounds that match its mode', (id) => {
    const theme = getTheme(id);
    const y = relativeLuminance(theme.colors.bg.srgb);
    if (theme.mode === 'dark') expect(y).toBeLessThan(0.2);
    else expect(y).toBeGreaterThan(0.6);
  });

  it('name no company or trademark (D10)', () => {
    const text = JSON.stringify(BUILTIN_THEMES).toLowerCase();
    for (const word of ['anthropic', 'claude', 'google', 'apple', 'microsoft', 'github', 'twitter']) {
      expect(text).not.toContain(word);
    }
    expect(getTheme('clay').name).toBe('Clay');
  });

  it('carry plain-JSON tokens', () => {
    for (const theme of BUILTIN_THEMES) {
      const tokens = themeTokens(theme);
      expect(JSON.parse(JSON.stringify(tokens))).toEqual(tokens);
    }
  });
});

/** The six ways a theme can differ. */
function dimensions(a: Theme, b: Theme): string[] {
  const differs = (f: (t: Theme) => unknown): boolean => JSON.stringify(f(a)) !== JSON.stringify(f(b));
  const out: string[] = [];
  const colorDistance =
    oklabDistance(a.colors.bg.srgb, b.colors.bg.srgb) + oklabDistance(a.colors.accent.srgb, b.colors.accent.srgb);
  if (colorDistance > 0.15) out.push('color');
  if (
    differs((t) => [
      t.type.families.display,
      t.type.families.body,
      t.type.labelFamily,
      t.type.weights.display,
      t.type.scale.display,
    ])
  )
    out.push('type');
  if (differs((t) => [t.shape.radius, t.shape.stroke, t.shape.corner, t.shape.dash])) out.push('shape');
  if (differs((t) => t.texture)) out.push('texture');
  if (differs((t) => [t.motion.easing, t.motion.stagger, t.motion.overshoot, t.motion.camera, t.motion.duration]))
    out.push('motion');
  if (differs((t) => [t.sound, t.caption])) out.push('sound and captions');
  return out;
}

describe('built-in themes are distinct', () => {
  it('differ from every other one in at least five of six dimensions, and in color by a clear margin', () => {
    for (let i = 0; i < BUILTIN_THEMES.length; i++) {
      for (let j = i + 1; j < BUILTIN_THEMES.length; j++) {
        const a = BUILTIN_THEMES[i] as Theme;
        const b = BUILTIN_THEMES[j] as Theme;
        expect(dimensions(a, b).length, `${a.id} and ${b.id}: ${dimensions(a, b).join(', ')}`).toBeGreaterThanOrEqual(
          5,
        );
        expect(
          oklabDistance(a.colors.bg.srgb, b.colors.bg.srgb) + oklabDistance(a.colors.accent.srgb, b.colors.accent.srgb),
        ).toBeGreaterThan(0.1);
      }
    }
  });

  it('keep the signatures the briefs call for', () => {
    expect(getTheme('terminal').type.families).toMatchObject({ display: 'JetBrains Mono', body: 'JetBrains Mono' });
    expect(getTheme('terminal').mode).toBe('dark');
    expect(getTheme('chalk').type.families.body).toBe('Caveat');
    const clay = getTheme('clay');
    expect(clay.mode).toBe('light');
    expect(clay.type.families.display).toBe('Source Serif 4');
    expect(clay.colors.accent.oklch[2]).toBeGreaterThan(25);
    expect(clay.colors.accent.oklch[2]).toBeLessThan(55);
    const blueprint = getTheme('blueprint');
    expect(blueprint.colors.bg.oklch[2]).toBeGreaterThan(240);
    expect(blueprint.colors.bg.oklch[2]).toBeLessThan(275);
    expect(blueprint.shape.dash.length).toBeGreaterThan(0);
    expect(getTheme('paper').texture.paper).toBeGreaterThan(0.4);
    expect(getTheme('swiss').shape.radius).toEqual({ sm: 0, md: 0, lg: 0 });
    expect(getTheme('playful').motion.overshoot).toBe('playful');
  });
});
