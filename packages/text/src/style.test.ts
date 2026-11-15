import { describe, expect, it } from 'vitest';
import { fontLibrary, mergeTokens, resolveStyle, resolveToken, TYPE_TOKENS } from './index.ts';

describe('type tokens', () => {
  it('resolve by name, and every built-in names curated families', () => {
    expect(resolveToken('headline', 'p')).toBe(TYPE_TOKENS.headline);
    for (const [name, token] of Object.entries(TYPE_TOKENS)) {
      const style = resolveStyle([token], `tokens.${name}`);
      expect(style.size, name).toBeGreaterThan(0);
      expect(fontLibrary.get(style.families[0] as string)?.builtin, name).toBe(true);
    }
  });

  it('reject unknown names and fields', () => {
    expect(() => resolveToken('headlin', 'nodes.t.props.style')).toThrow(/No type token "headlin"/);
    expect(() => resolveToken({ sise: 4 }, 'nodes.t.props.style')).toThrow(/Unknown style field "sise"/);
    expect(() => resolveToken({ weight: 2000 }, 'p')).toThrow(/Weights run from 1 to 1000/);
    expect(() => resolveToken({ features: { lig: 1 } }, 'p')).toThrow(/four-character OpenType tag/);
    expect(() => resolveToken({ locale: 'not a locale!' }, 'p')).toThrow(/not a valid BCP 47 language tag/);
    expect(resolveToken({ locale: 'ar-EG' }, 'p')).toEqual({ locale: 'ar-EG' });
  });
});

describe('style resolution', () => {
  it('layers base, token and overrides, with the fallback chain after the style families', () => {
    const style = resolveStyle([TYPE_TOKENS.display as object, { size: 120, features: { tnum: true } }], 'p');
    expect(style.families.slice(0, 2)).toEqual(['Inter', 'Noto Sans']);
    expect(style.families).toEqual(['Inter', ...fontLibrary.fallback]);
    expect(style).toMatchObject({ size: 120, italic: false, features: { tnum: 1 }, lineHeight: 1.05 });
    expect(style.variations).toEqual({ wght: 800, opsz: 120 });
    // Tracking is in em of the token size.
    expect(style.letterSpacing).toBeCloseTo(-0.02 * 120);
  });

  it('canonicalizes family names, removes repeats, and lets [] turn fallback off', () => {
    const style = resolveStyle([{ font: ['noto naskh arabic', 'INTER', 'Inter'], fallback: [] }], 'p');
    expect(style.families).toEqual(['Noto Naskh Arabic', 'Inter']);
    expect(() => resolveStyle([{ font: 'Comic Neue' }], 'nodes.t.props')).toThrow(/No font family "Comic Neue"/);
  });

  it('maps weight, stretch and optical size to axes, keeping other axes', () => {
    const style = resolveStyle(
      [{ font: 'Noto Sans', weight: 650, stretch: 80, opticalSize: 12, axes: { GRAD: 20 } }],
      'p',
    );
    expect(style.variations).toEqual({ GRAD: 20, wght: 650, opsz: 12, wdth: 80 });
  });

  it('scales sizes and pixel spacings for auto-fit, with an automatic opsz following the size', () => {
    const style = resolveStyle([{ size: 40, letterSpacing: 2, wordSpacing: 4 }], 'p', 0.5);
    expect(style).toMatchObject({ size: 20, letterSpacing: 1, wordSpacing: 2 });
    expect(style.variations.opsz).toBe(20);
  });

  it('letterSpacing in px and tracking in em replace each other in later layers', () => {
    expect(mergeTokens([{ tracking: 0.1 }, { letterSpacing: 3 }])).toEqual({ letterSpacing: 3 });
    expect(mergeTokens([{ letterSpacing: 3 }, { tracking: 0.1 }])).toEqual({ tracking: 0.1 });
    expect(mergeTokens([{ axes: { wght: 1 } }, { axes: { wdth: 2 } }])).toEqual({ axes: { wght: 1, wdth: 2 } });
  });
});
