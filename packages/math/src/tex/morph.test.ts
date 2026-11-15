import { composition, keyframes, type PathOp, prepare } from '@omni/core';
import { contourBounds, parsePath } from '@omni/vector';
import { describe, expect, it } from 'vitest';
import { tex } from '../api.ts';
import '../index.ts';
import { layoutTex } from './layout.ts';
import { lcsPairs, morphTex, planTexMorph } from './morph.ts';
import { decodeMorph, TEX_SOURCE } from './node.ts';
import { staticPieces, type TexPiece } from './pieces.ts';

const bounds = (d: string) => contourBounds(parsePath(d)) as [number, number, number, number];
const center = (d: string): [number, number] => {
  const b = bounds(d);
  return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
};
const piece = (pieces: TexPiece[], color: string | null, opacity = 1) =>
  pieces.find((p) => p.from === color && p.to === color && p.opacity === opacity);
const PLACE = { size: 48, anchorX: 0.5, anchorY: 0.5 };

describe('longest common subsequence', () => {
  it('pairs keys in order and prefers earlier matches', () => {
    expect(lcsPairs(['a', 'b', 'c'], ['b', 'c', 'a'])).toEqual([
      [1, 0],
      [2, 1],
    ]);
    expect(lcsPairs(['x', '+', 'x'], ['x'])).toEqual([[0, 0]]);
    expect(lcsPairs([], ['x'])).toEqual([]);
  });
});

describe('morphTex: same-id terms morph or move, the rest fade or scale', () => {
  it('pair 1, a swap: both terms move by id, the rest moves by LCS, nothing fades', () => {
    const from = '{{lhs: a^2}} + {{rhs: b^2}} = c^2';
    const to = '{{rhs: b^2}} + {{lhs: a^2}} = c^2';
    const colors = { lhs: '#ff0000', rhs: '#0000ff' };
    const m = morphTex(from, to, { colors });
    const byId = m.plan.pairs.filter((p) => p.by === 'id');
    expect(byId.map((p) => p.term)).toEqual(['lhs', 'lhs', 'rhs', 'rhs']);
    expect(byId.every((p) => p.mode === 'move')).toBe(true);
    expect(m.plan.pairs.filter((p) => p.by === 'lcs')).toHaveLength(4);
    expect(m.plan.leaving).toEqual([]);
    expect(m.plan.arriving).toEqual([]);
    // Endpoints are exactly the still expressions.
    expect(m(0)).toBe(staticPieces(layoutTex(from), PLACE, colors));
    expect(m(1)).toBe(staticPieces(layoutTex(to), PLACE, colors));
    // Halfway, each term sits halfway between where it starts and where it ends, at full opacity.
    const a0 = center(piece(m(0), '#ff0000')?.d as string);
    const a1 = center(piece(m(1), '#ff0000')?.d as string);
    const mid = center(piece(m(0.5), '#ff0000')?.d as string);
    expect(mid[0]).toBeCloseTo((a0[0] + a1[0]) / 2, 2);
    expect(mid[1]).toBeCloseTo((a0[1] + a1[1]) / 2, 2);
    expect(m(0.5).every((p) => p.opacity === 1)).toBe(true);
  });

  it('pair 2, a quadratic divided by a: term a morphs into its two copies, new fraction bars fade in', () => {
    const from = '{{a: a}}x^2 + {{b: b}}x + {{c: c}} = 0';
    const to = 'x^2 + \\frac{{{b: b}}}{{{a: a}}}x + \\frac{{{c: c}}}{{{a: a}}} = 0';
    const m = morphTex(from, to, { colors: { a: '#ff0000' } });
    const terms = Object.fromEntries(m.plan.pairs.filter((p) => p.by === 'id').map((p) => [p.term, p]));
    expect(terms.a).toMatchObject({ mode: 'morph', from: [0] });
    expect(terms.a?.to).toHaveLength(2);
    expect(terms.b?.mode).toBe('move');
    expect(terms.c?.mode).toBe('move');
    const arriving = m.plan.arriving.map((j) => m.plan.to.glyphs[j]?.key);
    expect(arriving).toEqual(['rect', 'rect']);
    expect(m.plan.leaving).toEqual([]);
    // Fading: arriving glyphs at the progress, matched ones at full opacity; the morphing term is one piece.
    const quarter = m(0.25);
    expect(quarter.filter((p) => p.opacity !== 1).map((p) => p.opacity)).toEqual([0.25]);
    const red = piece(quarter, '#ff0000');
    expect(red).toBeDefined();
    const start = bounds(piece(m(0), '#ff0000')?.d as string);
    const end = bounds(piece(m(1), '#ff0000')?.d as string);
    const now = bounds(red?.d as string);
    expect(now[2] - now[0]).toBeGreaterThan(Math.min(start[2] - start[0], end[2] - end[0]) - 1);
  });

  it('pair 3, a renamed term: matches maps ids, and differing glyphs morph as one shape', () => {
    const from = '{{p: (a+b)^2}} = {{q: c}}';
    const to = '{{s: a^2 + 2ab + b^2}} = {{q: c}}';
    const m = morphTex(from, to, { matches: { p: 's' }, colors: { p: '#00ff00', s: '#00ff00' } });
    const p = m.plan.pairs.find((x) => x.term === 'p');
    expect(p).toMatchObject({ by: 'id', mode: 'morph' });
    expect(p?.from).toHaveLength(m.plan.from.glyphs.filter((g) => g.ids.includes('p')).length);
    expect(m.plan.pairs.find((x) => x.term === 'q')?.mode).toBe('move');
    expect(m.plan.leaving).toEqual([]);
    expect(m.plan.arriving).toEqual([]);
    const half = m(0.5);
    expect(piece(half, '#00ff00')?.d).not.toBe(piece(m(0), '#00ff00')?.d);
    expect(piece(half, '#00ff00')?.d).not.toBe(piece(m(1), '#00ff00')?.d);
    // Without the rename the terms do not match and fade instead.
    const plain = morphTex(from, to);
    expect(plain.plan.pairs.some((x) => x.term === 'p')).toBe(false);
  });

  it('pair 4, scale mode: unmatched glyphs grow from their own center at full opacity', () => {
    const from = '{{a: a}} + {{b: b}}';
    const to = '{{a: a}} + {{b: b}} + {{c: c}}';
    const colors = { c: '#ff8800' };
    const m = morphTex(from, to, { unmatched: 'scale', colors });
    expect(m.plan.arriving.map((j) => m.plan.to.glyphs[j]?.key)).toEqual(['2B', '1D450']);
    const end = bounds(piece(m(1), '#ff8800')?.d as string);
    const half = bounds(piece(m(0.5), '#ff8800')?.d as string);
    expect(half[2] - half[0]).toBeCloseTo((end[2] - end[0]) / 2, 2);
    expect((half[0] + half[2]) / 2).toBeCloseTo((end[0] + end[2]) / 2, 2);
    expect(m(0.5).every((x) => x.opacity === 1)).toBe(true);
    const faded = morphTex(from, to, { colors })(0.5);
    expect(faded.some((x) => x.opacity === 0.5)).toBe(true);
  });

  it('matches leftover glyphs in order only: a glyph that changes sides fades', () => {
    const plan = planTexMorph(layoutTex('{{x: x}} + 1'), layoutTex('1 + {{x: x}}'));
    expect(plan.pairs.map((p) => p.by)).toEqual(['id', 'lcs']);
    expect(plan.leaving).toHaveLength(1);
    expect(plan.arriving).toHaveLength(1);
  });
});

describe('the tex node morphs when its tex prop animates', () => {
  it('interpolates TeX source into a morph state, exact at the ends', () => {
    const k = TEX_SOURCE as { interpolate: (a: string, b: string, u: number) => string };
    expect(k.interpolate('a', 'b', 0)).toBe('a');
    expect(k.interpolate('a', 'b', 1)).toBe('b');
    expect(k.interpolate('a', 'b', 1.2)).toBe('b');
    expect(decodeMorph(k.interpolate('a+b', 'b+a', 0.25))).toEqual({ from: 'a+b', to: 'b+a', progress: 0.25 });
    expect(decodeMorph('plain')).toBeNull();
  });

  it('draws the source expressions at the keyframes and the morph between them', () => {
    const A = '{{l: a}} + {{r: b}}';
    const B = '{{r: b}} + {{l: a}}';
    const ir = composition({
      id: 'm',
      width: 400,
      height: 200,
      fps: 10,
      duration: 2,
      children: [
        tex({
          id: 'eq',
          x: 200,
          y: 100,
          fill: '#ffffff',
          tex: keyframes([
            [0.5, A],
            [1.5, B, 'linear'],
          ]),
        }),
      ],
    });
    const plan = prepare(ir);
    const ds = (t: number) => (plan.evaluate(t).ops.filter((o) => o.op === 'path') as PathOp[]).map((o) => o.d);
    const still = (s: string) => staticPieces(layoutTex(s), PLACE, {}).map((p) => p.d);
    expect(ds(0)).toEqual(still(A));
    expect(ds(0.5)).toEqual(still(A));
    expect(ds(1.5)).toEqual(still(B));
    expect(ds(1)).not.toEqual(still(A));
    expect(ds(1)).not.toEqual(still(B));
    const op = plan.evaluate(1).ops.find((o) => o.op === 'path') as PathOp;
    expect(op.matrix).toEqual([1, 0, 0, 1, 200, 100]);
  });
});
