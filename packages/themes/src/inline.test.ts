import { composition, evaluate, OmniError } from '@omni/core';
import { text, textReady } from '@omni/text';
import { beforeAll, describe, expect, it } from 'vitest';
import { sampleInput } from '../test/fixtures.ts';
import {
  checkInlineTheme,
  clay,
  defineTheme,
  findTheme,
  inlineTheme,
  resolveThemeTokens,
  themeRef,
  themeTokens,
} from './index.ts';

beforeAll(async () => {
  await textReady();
});

const mine = defineTheme({ ...sampleInput(), id: 'inline-mine' });

describe('inline themes', () => {
  it('resolves tokens from the carried definition, not the registry', () => {
    expect(findTheme('inline-mine')).toBeUndefined();
    const ref = themeRef(mine);
    expect(ref.id).toBe('inline-mine');
    expect(resolveThemeTokens(ref.id, ref.tokens)).toEqual(themeTokens(mine));
  });

  it('takes the carried theme even when the id is a registered one', () => {
    const tokens = JSON.parse(
      JSON.stringify({ ...clay, name: 'Not clay', colors: { ...clay.colors, accent: mine.colors.accent } }),
    );
    expect(resolveThemeTokens('clay', tokens)['color.accent']).toBe(mine.colors.accent.srgb);
    expect(resolveThemeTokens('clay')['color.accent']).toBe(clay.colors.accent.srgb);
  });

  it('survives JSON and structured cloning (what a worker thread receives)', () => {
    const ref = themeRef(mine);
    expect(structuredClone(ref)).toEqual(ref);
    expect(JSON.parse(JSON.stringify(ref))).toEqual(ref);
    expect(resolveThemeTokens(ref.id, JSON.parse(JSON.stringify(ref)).tokens)).toEqual(themeTokens(mine));
  });

  it('accepts a definition as written (a ThemeInput) as well as the stored form', () => {
    const input = JSON.parse(JSON.stringify({ ...sampleInput(), id: 'written' }));
    expect(inlineTheme('written', input).id).toBe('written');
  });

  it('reports every problem of a bad definition, and an id that differs from theme.id', () => {
    const bad = JSON.parse(JSON.stringify(mine));
    bad.colors.ink = 'nope';
    bad.type.families.display = 'Comic Sans';
    const checked = checkInlineTheme('inline-mine', bad);
    expect(checked.ok).toBe(false);
    if (!checked.ok)
      expect(checked.issues.map((i) => i.code)).toEqual(['OMNI_THEME_BAD_COLOR', 'OMNI_THEME_UNKNOWN_FONT']);
    expect(() => inlineTheme('inline-mine', bad)).toThrow(OmniError);
    const other = checkInlineTheme('different', themeRef(mine).tokens);
    expect(other.ok).toBe(false);
    if (!other.ok) expect(other.issues[0]?.path).toBe('theme.tokens.id');
  });

  it('themes a composition with only { id } exactly as before, and an inline one like the registered theme', () => {
    const fill = (theme: { id: string; tokens?: never } | ReturnType<typeof themeRef>) => {
      const ir = composition({
        id: 'c',
        width: 200,
        height: 100,
        fps: 10,
        duration: 1,
        theme,
        children: [text({ id: 't', text: 'Hi' })],
      });
      return JSON.stringify(evaluate(ir, 0).ops);
    };
    expect(fill({ id: 'clay' })).toBe(fill(themeRef(clay)));
    expect(fill({ id: 'clay' })).not.toBe(fill(themeRef(mine)));
  });
});
