import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OmniError } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { sampleInput } from '../test/fixtures.ts';
import { defineTheme, THEME_ERRORS, themeError, validateTheme } from './index.ts';

const ERRORS_MD = readFileSync(fileURLToPath(new URL('../../../docs/agents/errors.md', import.meta.url)), 'utf8');

describe('defineTheme', () => {
  it('stores colors as OKLCH with an sRGB fallback, from hex, oklch() text or { oklch }', () => {
    const theme = defineTheme(sampleInput());
    expect(theme.colors.bg.srgb).toBe('#10141c');
    expect(theme.colors.bg.oklch[0]).toBeGreaterThan(0.1);
    expect(theme.colors.bg.oklch[0]).toBeLessThan(0.25);
    expect(theme.colors.accent.srgb).toMatch(/^#[0-9a-f]{6}$/);
    expect(theme.colors.accent.oklch).toEqual([0.8, 0.13, 210]);
    expect(theme.colors.accent2.oklch).toEqual([0.82, 0.15, 85]);
    expect(theme.colors.accent2.srgb).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('fills the optional parts and is idempotent on its own output', () => {
    const theme = defineTheme(sampleInput());
    expect(theme.texture).toEqual({ grain: 0, paper: 0, scanlines: 0 });
    expect(theme.sound).toEqual({ sounds: {} });
    expect(theme.caption.background).toBe('surface');
    expect(defineTheme(theme)).toEqual(theme);
  });

  it('writes font families in their canonical spelling', () => {
    const input = sampleInput();
    input.type.families.body = 'inter';
    input.type.families.mono = 'jetbrains mono';
    const theme = defineTheme(input);
    expect(theme.type.families.body).toBe('Inter');
    expect(theme.type.families.mono).toBe('JetBrains Mono');
  });

  it('throws the first problem and lists every one in details.issues', () => {
    // biome-ignore lint/suspicious/noExplicitAny: the test breaks a valid theme on purpose
    const input = sampleInput() as unknown as Record<string, any>;
    input.id = 'Not Valid';
    input.colors.ink = 'banana';
    input.type.families.display = 'Comic Sans';
    input.motion.easing.enter = 'cubic-sideways';
    input.motion.duration.base = 0;
    input.sound = { sounds: { boing: { preset: 'pop' }, appear: { preset: 'squeak' } } };
    input.extra = true;
    let error: unknown;
    try {
      defineTheme(input as never);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(OmniError);
    const issues = (error as OmniError).details?.issues as { code: string; path: string; hint: string }[];
    const byPath = new Map(issues.map((i) => [i.path, i]));
    expect(byPath.get('theme.id')?.code).toBe('OMNI_THEME_BAD_ID');
    expect(byPath.get('theme.colors.ink')?.code).toBe('OMNI_THEME_BAD_COLOR');
    expect(byPath.get('theme.type.families.display')?.code).toBe('OMNI_THEME_UNKNOWN_FONT');
    expect(byPath.get('theme.motion.easing.enter')?.code).toBe('OMNI_THEME_BAD_MOTION');
    expect(byPath.get('theme.motion.duration.base')?.code).toBe('OMNI_THEME_BAD_MOTION');
    expect(byPath.get('theme.sound.sounds.boing')?.code).toBe('OMNI_THEME_BAD_SOUND');
    expect(byPath.get('theme.sound.sounds.appear.preset')?.code).toBe('OMNI_THEME_BAD_SOUND');
    expect(byPath.get('theme.extra')?.code).toBe('OMNI_THEME_INVALID');
    for (const issue of issues) expect(issue.hint.length).toBeGreaterThan(10);
  });

  it('reports a missing role, a missing section and a wrong type with paths', () => {
    // biome-ignore lint/suspicious/noExplicitAny: the test breaks a valid theme on purpose
    const input = sampleInput() as unknown as Record<string, any>;
    delete input.colors.grid;
    delete input.shape;
    input.type.scale.body = 'big';
    const result = validateTheme(input);
    expect(result.ok).toBe(false);
    const paths = result.issues.map((i) => i.path);
    expect(paths).toContain('theme.colors.grid');
    expect(paths).toContain('theme.shape');
    expect(paths).toContain('theme.type.scale.body');
  });

  it('keeps a very saturated hex as written (it is its own source of truth)', () => {
    const input = sampleInput();
    const theme = defineTheme({ ...input, colors: { ...input.colors, accent: '#00009c' } });
    expect(theme.colors.accent.srgb).toBe('#00009c');
  });

  it('rejects an srgb fallback that disagrees with its oklch value', () => {
    const input = sampleInput();
    input.colors.accent = { oklch: [0.8, 0.13, 210], srgb: '#ff0000' };
    const result = validateTheme(input);
    expect(result.ok).toBe(false);
    expect(result.issues[0]?.code).toBe('OMNI_THEME_BAD_COLOR');
  });

  it('gamut-maps an out-of-gamut OKLCH color to the same lightness and hue', () => {
    const input = sampleInput();
    input.colors.accent = { oklch: [0.6, 0.4, 150] };
    const theme = defineTheme(input);
    expect(theme.colors.accent.oklch).toEqual([0.6, 0.4, 150]);
    expect(theme.colors.accent.srgb).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('rejects a font without Latin letters for body text', () => {
    const input = sampleInput();
    input.type.families.body = 'Noto Naskh Arabic';
    const result = validateTheme(input);
    expect(result.ok).toBe(false);
    expect(result.issues[0]?.code).toBe('OMNI_THEME_UNKNOWN_FONT');
  });
});

const SRC = fileURLToPath(new URL('.', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : [];
  });
}

describe('theme error catalog', () => {
  it('lists every code the source raises, with a hint and an anchor', () => {
    const used = new Set<string>();
    for (const file of sourceFiles(SRC)) {
      for (const match of readFileSync(file, 'utf8').matchAll(/'(OMNI_THEME_[A-Z_]+)'/g)) used.add(match[1] as string);
    }
    expect(used.size).toBeGreaterThanOrEqual(8);
    for (const code of used) expect(Object.keys(THEME_ERRORS), `${code} is not in THEME_ERRORS`).toContain(code);
    const error = themeError('OMNI_THEME_UNKNOWN', 'x', { path: 'theme.id' });
    expect(error.hint).toContain('registerTheme');
    expect(error.docAnchor).toBe('docs/agents/errors.md#omni_theme_unknown');
  });

  it('documents every theme code in docs/agents/errors.md', () => {
    for (const code of Object.keys(THEME_ERRORS)) {
      expect(ERRORS_MD, `${code} is missing from errors.md`).toContain(`### ${code}\n`);
    }
  });
});
