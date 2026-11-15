import { withPurityGuard } from '@omni/core/test-utils';
import { describe, expect, it } from 'vitest';
import { layoutTex, layoutTexUncached } from './layout.ts';
import { expandTerms } from './shorthand.ts';

const code = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
};

describe('term shorthand', () => {
  it('expands {{id: tex}} into \\cssId, nested, and leaves plain groups alone', () => {
    expect(expandTerms('{{lhs: a^2}} = c')).toBe('\\cssId{lhs}{a^2} = c');
    expect(expandTerms('{{f: \\frac{{{n: 1}}}{2}}}')).toBe('\\cssId{f}{\\frac{\\cssId{n}{1}}{2}}');
    expect(expandTerms('{{a}} + {x}')).toBe('{{a}} + {x}');
    expect(expandTerms('\\{{x: 1}\\}')).toBe('\\{{x: 1}\\}');
    expect(code(() => expandTerms('{{a: x + 1'))).toBe('OMNI_MATH_BAD_TERM');
    expect(code(() => expandTerms('{{a: x} + 1'))).toBe('OMNI_MATH_BAD_TERM');
  });
});

describe('TeX layout', () => {
  it('turns MathJax output into positioned glyphs with term ids and colors', () => {
    const l = layoutTex('{{lhs: a^2}} + b^2 = \\color{red}{c}^2');
    expect(l.terms).toEqual(['lhs']);
    expect(l.glyphs.map((g) => g.key)).toEqual(['1D44E', '32', '2B', '1D44F', '32', '3D', '1D450', '32']);
    expect(l.glyphs.slice(0, 2).every((g) => g.ids.join() === 'lhs')).toBe(true);
    expect(l.glyphs[2]?.ids).toEqual([]);
    // MathJax scales superscripts by 0.707 (written as such in its output).
    expect(l.glyphs[1]?.scale).toBeCloseTo(707 / 1000, 9);
    expect(l.glyphs[6]?.color).toBe('red');
    // Glyphs run left to right in reading order, inside the box, with the baseline at y = 0.
    const xs = l.glyphs.map((g) => g.bounds[0]);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    for (const g of l.glyphs) {
      expect(g.bounds[0]).toBeGreaterThanOrEqual(l.box.x - 1);
      expect(g.bounds[2]).toBeLessThanOrEqual(l.box.x + l.box.width + 1);
      expect(g.bounds[1]).toBeGreaterThanOrEqual(l.box.y - 1);
      expect(g.bounds[3]).toBeLessThanOrEqual(l.box.y + l.box.height + 1);
    }
    expect(l.glyphs[0]?.bounds[3]).toBeCloseTo(11, 0);
  });

  it('draws rules (fraction bars, radicals) as rect glyphs, and keeps glyphs of equal outline equal', () => {
    const l = layoutTex('\\frac{a}{b} + \\sqrt{x}');
    expect(l.glyphs.filter((g) => g.key === 'rect')).toHaveLength(2);
    const a1 = layoutTex('a + a').glyphs;
    expect(a1[0]?.shape).toBe(a1[2]?.shape);
    expect(a1[0]?.bounds[0]).not.toBe(a1[2]?.bounds[0]);
  });

  it('caches by source and display style, and converts without shared state', () => {
    expect(layoutTex('x + y')).toBe(layoutTex('x + y'));
    expect(layoutTex('\\sum_k k', false)).not.toEqual(layoutTex('\\sum_k k', true));
    const first = layoutTexUncached('\\frac{1}{2} \\mathbb{R}');
    layoutTexUncached('\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix} \\tag{1}');
    expect(layoutTexUncached('\\frac{1}{2} \\mathbb{R}')).toEqual(first);
  });

  it('converts inside frame code: no clock, randomness or timers, even for bundled dynamic font ranges', () => {
    const sources = [
      '\\mathbb{R} \\Rightarrow \\mathcal{L} \\mathfrak{g} \\mathscr{A}',
      '\\int_0^1 f\\,dx \\oint \\nleq \\lesssim \\checkmark',
      '\\mathsf{A}\\mathtt{B} \\text{é}',
      '\\left( \\frac{a}{b} \\right)^2 \\overbrace{a+b}^{n}',
    ];
    const made = withPurityGuard(() => sources.map((s) => layoutTexUncached(s)));
    expect(made.map((l) => l.glyphs.length)).toEqual([5, 10, 3, 11]);
  });

  it('places glyph pieces of nested viewports (long braces) by their viewBox and clips them to it', () => {
    // MathJax builds this brace from end and middle glyphs plus two stretched extenders, each inside an
    // <svg x="932" width="1158.2" viewBox="289.5 548 1158.2 246"> (and x="3953.2" width="1159.2" for the second).
    const l = layoutTex('\\overbrace{1 + 2 + \\cdots + n}^{n \\text{ terms}}');
    const extenders = l.glyphs.filter((g) => g.key === 'AF').sort((a, b) => a.bounds[0] - b.bounds[0]);
    expect(extenders).toHaveLength(2);
    const [first, second] = extenders as [(typeof extenders)[0], (typeof extenders)[0]];
    expect(first.bounds[0]).toBeCloseTo(932, 6);
    expect(first.bounds[2]).toBeCloseTo(932 + 1158.2, 6);
    expect(second.bounds[0]).toBeCloseTo(3953.2, 6);
    expect(second.bounds[2]).toBeCloseTo(3953.2 + 1159.2, 6);
    // The brace spans the content below it.
    const brace = l.glyphs.filter((g) => g.key === '23DE' || g.key === 'AF');
    expect(Math.min(...brace.map((g) => g.bounds[0]))).toBeLessThan(10);
    expect(Math.max(...brace.map((g) => g.bounds[2]))).toBeGreaterThan(l.box.width - 10);
  });

  it('reports TeX errors, macro definitions and unbundled characters', () => {
    expect(code(() => layoutTex('\\frac{1}'))).toBe('OMNI_MATH_TEX');
    expect(code(() => layoutTex('\\undefinedmacro'))).toBe('OMNI_MATH_TEX');
    expect(code(() => layoutTex('\\newcommand{\\R}{x}\\R'))).toBe('OMNI_MATH_TEX');
    expect(code(() => layoutTex('\\def\\foo{x}\\foo'))).toBe('OMNI_MATH_TEX');
    expect(code(() => layoutTex('x + \u05d0'))).toBe('OMNI_MATH_UNSUPPORTED');
    expect(code(() => layoutTex('\\text{\u0416}'))).toBe('OMNI_MATH_UNSUPPORTED');
  });
});
