import { composition, defaultRegistry, node, OmniError, prepare, type RectOp, rect } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { sampleInput } from '../test/fixtures.ts';
import {
  defineTheme,
  findTheme,
  getTheme,
  hasTheme,
  listThemes,
  registerTheme,
  resolveThemeTokens,
  themeIds,
  themeTokens,
  toCssText,
  toCssVariables,
  token,
  typeStyles,
} from './index.ts';

const sample = () => defineTheme(sampleInput());

describe('registry', () => {
  it('registers a theme and finds it by id', () => {
    const theme = registerTheme(sample());
    expect(getTheme('sample')).toBe(theme);
    expect(findTheme('sample')).toBe(theme);
    expect(hasTheme('sample')).toBe(true);
    expect(themeIds()).toContain('sample');
    expect(listThemes()).toContain(theme);
  });

  it('accepts the same theme twice, refuses a different one under the same id, and replaces on request', () => {
    registerTheme(sample());
    expect(() => registerTheme(sample())).not.toThrow();
    const other = defineTheme({ ...sampleInput(), name: 'Other' });
    expect(() => registerTheme(other)).toThrow(OmniError);
    try {
      registerTheme(other);
    } catch (error) {
      expect((error as OmniError).code).toBe('OMNI_THEME_DUPLICATE');
    }
    expect(registerTheme(other, { replace: true }).name).toBe('Other');
    registerTheme(sample(), { replace: true });
  });

  it('names the closest ids when an id is unknown', () => {
    registerTheme(sample());
    try {
      getTheme('samle');
      expect.unreachable();
    } catch (error) {
      expect((error as OmniError).code).toBe('OMNI_THEME_UNKNOWN');
      expect((error as OmniError).message).toContain('sample');
      expect((error as OmniError).path).toBe('theme.id');
    }
  });

  it('refuses a theme that does not validate', () => {
    const broken = { ...sample(), id: 'Broken Id' };
    expect(() => registerTheme(broken)).toThrow(OmniError);
  });
});

describe('theme tokens', () => {
  const theme = sample();
  const tokens = themeTokens(theme);

  it('flattens to dotted keys with JSON values', () => {
    expect(tokens['color.bg']).toBe('#10141c');
    expect(tokens['color.accent.oklch']).toEqual([0.8, 0.13, 210]);
    expect(tokens['type.family.mono']).toBe('JetBrains Mono');
    expect(tokens['shape.radius.md']).toBe(8);
    expect(tokens['shape.cap']).toBe('round');
    expect(tokens['motion.easing.enter']).toBe('cubic-out');
    expect(tokens['motion.spring.snappy']).toEqual({ stiffness: 300, damping: 28, mass: 1 });
    expect(tokens['motion.duration.base']).toBe(0.45);
    expect(tokens['texture.grain']).toBe(0);
    expect(JSON.parse(JSON.stringify(tokens))).toEqual(tokens);
  });

  it('builds the type tokens @omni/text reads, from the scale, weights and families', () => {
    const styles = typeStyles(theme);
    expect(styles.display).toEqual({ font: 'Inter', size: 96, weight: 800, lineHeight: 1.05, tracking: -0.02 });
    expect(styles.code.font).toBe('JetBrains Mono');
    expect(styles.math.font).toBe('STIX Two Math');
    expect(styles.quote.italic).toBe(true);
    expect(tokens['type.body']).toEqual(styles.body);
  });

  it('turns the caption style into the captions node props', () => {
    const caption = tokens.caption as Record<string, unknown>;
    expect(caption.fill).toBe('#f1f5f9');
    expect(caption.highlight).toBe(theme.colors.accent.srgb);
    expect(caption.background).toBe('#19202bd9');
    expect(caption.fill).toBe('#f1f5f9');
  });

  it('are cached per theme and resolved by id', () => {
    registerTheme(sample());
    expect(resolveThemeTokens('sample')).toBe(resolveThemeTokens('sample'));
    expect(() => resolveThemeTokens('missing')).toThrow(/No theme "missing"/);
  });
});

describe('a composition with a theme', () => {
  it('hands the tokens to ctx.theme, through the default registry', () => {
    registerTheme(sample());
    const ir = composition({
      id: 'themed',
      width: 100,
      height: 100,
      fps: 10,
      duration: 1,
      theme: { id: 'sample' },
      children: [rect({ id: 'r', width: 10, height: 10, fill: token('color.accent') })],
    });
    expect(defaultRegistry.themeResolver).toBe(resolveThemeTokens);
    const prepared = prepare(ir);
    expect(prepared.plan.theme).toEqual(resolveThemeTokens('sample'));
    const fill = (prepared.evaluate(0).ops.find((o) => o.id === 'r') as unknown as RectOp).fill;
    expect(fill).toMatchObject({ type: 'solid' });
  });

  it('takes a token fallback when the composition has no theme, and throws without one', () => {
    const make = (fill: ReturnType<typeof token>) =>
      composition({ id: 'plain', width: 10, height: 10, fps: 10, duration: 1, children: [rect({ id: 'r', fill })] });
    expect(() => prepare(make(token('color.accent', '#ff0000'))).evaluate(0)).not.toThrow();
    expect(() => prepare(make(token('color.accent'))).evaluate(0)).toThrow(/no token "color.accent"/);
  });

  it('keeps token sources distinct, so two tokens never hash alike', () => {
    expect(token('color.accent').src).not.toBe(token('color.ink').src);
    expect(node('rect', { fill: token('color.ink') }).props.fill).toBeDefined();
  });

  it('rejects an unknown theme id when it is prepared', () => {
    expect(() =>
      prepare(composition({ id: 'bad', width: 10, height: 10, fps: 10, duration: 1, theme: { id: 'no-such-theme' } })),
    ).toThrow(/No theme "no-such-theme"/);
  });
});

describe('CSS variables', () => {
  const theme = sample();

  it('names colors, fonts, type, shape and motion', () => {
    const vars = toCssVariables(theme);
    expect(vars['--omni-color-bg']).toBe('#10141c');
    expect(vars['--omni-color-accent-oklch']).toBe('oklch(0.8 0.13 210)');
    expect(vars['--omni-font-body']).toBe('"Inter", system-ui, sans-serif');
    expect(vars['--omni-font-mono']).toBe('"JetBrains Mono", monospace');
    expect(vars['--omni-type-display-size']).toBe('96px');
    expect(vars['--omni-type-label-tracking']).toBe('0.04em');
    expect(vars['--omni-radius-md']).toBe('8px');
    expect(vars['--omni-stroke-regular']).toBe('2px');
    expect(vars['--omni-duration-base']).toBe('0.45s');
    expect(vars['--omni-stagger']).toBe('0.08s');
  });

  it('writes a rule with a selector and the color scheme', () => {
    const css = toCssText(theme, '.preview');
    expect(css.startsWith('.preview {\n  --omni-color-bg: #10141c;')).toBe(true);
    expect(css).toContain('color-scheme: dark;');
  });
});
