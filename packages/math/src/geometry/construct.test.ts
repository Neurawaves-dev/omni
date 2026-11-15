import { composition, type EllipseOp, prepare, tween } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { geometry } from '../api.ts';
import '../index.ts';
import { construct, type Element, type Shape } from './construct.ts';

const shapes = (elements: Element[], values: Record<string, number> = {}) =>
  Object.fromEntries(construct(elements, values).map((e) => [e.element.id, e.shape]));
const pointOf = (s: Shape | null | undefined) => (s?.kind === 'point' ? s.p : null);
const code = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
};

const BASE: Element[] = [
  { id: 'A', kind: 'point', at: [0, 0] },
  { id: 'B', kind: 'point', at: [4, 0] },
  { id: 'C', kind: 'point', at: [1, 3] },
];

describe('constructions', () => {
  it('builds midpoints, feet, intersections, perpendiculars and parallels', () => {
    const s = shapes([
      ...BASE,
      { id: 'AB', kind: 'segment', from: 'A', to: 'B' },
      { id: 'M', kind: 'midpoint', of: ['A', 'B'] },
      { id: 'M2', kind: 'midpoint', of: 'AB' },
      { id: 'H', kind: 'foot', from: 'C', to: 'AB' },
      { id: 'perp', kind: 'perpendicular', through: 'C', to: 'AB' },
      { id: 'par', kind: 'parallel', through: 'C', to: 'AB' },
      { id: 'X', kind: 'intersection', of: ['perp', 'AB'] },
      { id: 'AC', kind: 'line', through: ['A', 'C'] },
      { id: 'BC', kind: 'ray', from: 'B', through: 'C' },
      { id: 'Y', kind: 'intersection', of: ['AC', 'BC'] },
    ]);
    expect(pointOf(s.M)).toEqual([2, 0]);
    expect(pointOf(s.M2)).toEqual([2, 0]);
    expect(pointOf(s.H)).toEqual([1, 0]);
    expect(pointOf(s.X)?.[0]).toBeCloseTo(1, 12);
    expect(pointOf(s.X)?.[1]).toBeCloseTo(0, 12);
    expect(pointOf(s.Y)?.[0]).toBeCloseTo(1, 12);
    expect(pointOf(s.Y)?.[1]).toBeCloseTo(3, 12);
    expect(s.par).toMatchObject({ kind: 'line', p: [1, 3], d: [1, 0] });
  });

  it('intersects lines with circles and circles with circles in a fixed order, and finds tangents', () => {
    const s = shapes([
      { id: 'O', kind: 'point', at: [0, 0] },
      { id: 'c', kind: 'circle', center: 'O', radius: 5 },
      { id: 'P', kind: 'point', at: [-10, 3] },
      { id: 'Q', kind: 'point', at: [10, 3] },
      { id: 'l', kind: 'line', through: ['P', 'Q'] },
      { id: 'I0', kind: 'intersection', of: ['l', 'c'], which: 0 },
      { id: 'I1', kind: 'intersection', of: ['l', 'c'], which: 1 },
      { id: 'O2', kind: 'point', at: [6, 0] },
      { id: 'c2', kind: 'circle', center: 'O2', radius: 5 },
      { id: 'J0', kind: 'intersection', of: ['c', 'c2'], which: 0 },
      { id: 'J1', kind: 'intersection', of: ['c', 'c2'], which: 1 },
      { id: 'T', kind: 'point', at: [13, 0] },
      { id: 't0', kind: 'tangent', to: 'c', through: 'T', which: 0 },
      { id: 't1', kind: 'tangent', to: 'c', through: 'T', which: 1 },
      { id: 'E', kind: 'point', on: 'c', t: 0.25 },
      { id: 'In', kind: 'point', at: [2, 0] },
      { id: 'inside', kind: 'tangent', to: 'c', through: 'In' },
    ]);
    expect(pointOf(s.I0)).toEqual([-4, 3]);
    expect(pointOf(s.I1)).toEqual([4, 3]);
    expect(pointOf(s.J0)?.[0]).toBeCloseTo(3, 12);
    expect(Math.abs(pointOf(s.J0)?.[1] ?? 0)).toBeCloseTo(4, 12);
    expect(pointOf(s.J1)?.[1]).toBeCloseTo(-(pointOf(s.J0)?.[1] ?? 0), 12);
    for (const t of [s.t0, s.t1]) {
      if (t?.kind !== 'line') throw new Error('tangent');
      // Distance from the center to the tangent line is the radius, and the line passes through T.
      const dist = Math.abs(t.d[0] * (0 - t.p[1]) - t.d[1] * (0 - t.p[0])) / Math.hypot(t.d[0], t.d[1]);
      expect(dist).toBeCloseTo(5, 9);
      const cross = t.d[0] * (0 - t.p[1]) - t.d[1] * (13 - t.p[0]);
      expect(cross).toBeCloseTo(0, 9);
    }
    expect(pointOf(s.E)?.[0]).toBeCloseTo(0, 12);
    expect(pointOf(s.E)?.[1]).toBeCloseTo(5, 12);
    expect(s.inside).toBeNull();
  });

  it('measures angles the short way and builds arcs and polygons', () => {
    const s = shapes([
      ...BASE,
      { id: 'a', kind: 'angle', at: 'A', from: 'B', to: 'C' },
      { id: 'arc', kind: 'arc', center: 'A', from: 'B', to: 'C' },
      { id: 'tri', kind: 'polygon', points: ['A', 'B', 'C'] },
    ]);
    expect(s.a).toMatchObject({ kind: 'angle', a0: 0 });
    expect((s.a as { sweep: number }).sweep).toBeCloseTo(Math.atan2(3, 1), 12);
    expect(s.arc).toMatchObject({ kind: 'arc', r: 4 });
    expect(s.tri).toEqual({
      kind: 'polygon',
      points: [
        [0, 0],
        [4, 0],
        [1, 3],
      ],
    });
  });

  it('reads values in expressions, and gives null for configurations with no answer, and for their dependents', () => {
    const elements: Element[] = [
      { id: 'A', kind: 'point', at: [0, 0] },
      { id: 'B', kind: 'point', at: [4, 0] },
      { id: 'C', kind: 'point', at: [0, 'h'] },
      { id: 'D', kind: 'point', at: [4, 'h + k'] },
      { id: 'AB', kind: 'line', through: ['A', 'B'] },
      { id: 'CD', kind: 'line', through: ['C', 'D'] },
      { id: 'X', kind: 'intersection', of: ['AB', 'CD'] },
      { id: 'M', kind: 'midpoint', of: ['X', 'A'] },
    ];
    const meeting = shapes(elements, { h: 2, k: -1 });
    expect(pointOf(meeting.X)?.[0]).toBeCloseTo(8, 12);
    expect(pointOf(meeting.M)?.[0]).toBeCloseTo(4, 12);
    const parallel = shapes(elements, { h: 2, k: 0 });
    expect(parallel.X).toBeNull();
    expect(parallel.M).toBeNull();
  });

  it('rejects structural mistakes', () => {
    expect(code(() => construct([{ id: 'A', kind: 'blob' as never }], {}))).toBe('OMNI_MATH_BAD_CONSTRUCTION');
    expect(code(() => construct([{ id: 'M', kind: 'midpoint', of: ['A', 'B'] }], {}))).toBe(
      'OMNI_MATH_BAD_CONSTRUCTION',
    );
    expect(code(() => construct([...BASE, { id: 'A', kind: 'point', at: [1, 1] }], {}))).toBe(
      'OMNI_MATH_BAD_CONSTRUCTION',
    );
    expect(
      code(() =>
        construct(
          [
            ...BASE,
            { id: 'AB', kind: 'segment', from: 'A', to: 'B' },
            { id: 'c', kind: 'circle', center: 'AB', radius: 1 },
          ],
          {},
        ),
      ),
    ).toBe('OMNI_MATH_BAD_CONSTRUCTION');
    expect(code(() => construct([{ id: 'A', kind: 'point', at: ['nope + 1', 0] }], {}))).toBe('OMNI_MATH_BAD_EXPR');
  });
});

describe('the geometry node', () => {
  it('moves every dependent with an animated point', () => {
    const ir = composition({
      id: 'g',
      width: 640,
      height: 360,
      fps: 10,
      duration: 2,
      children: [
        geometry({
          id: 'tri',
          values: tween({ cx: 100 }, { cx: 500 }, { duration: 2, easing: 'linear' }),
          elements: [
            { id: 'A', kind: 'point', at: [50, 300] },
            { id: 'B', kind: 'point', at: [550, 300] },
            { id: 'C', kind: 'point', at: ['cx', 60] },
            { id: 'AB', kind: 'segment', from: 'A', to: 'B' },
            { id: 'H', kind: 'foot', from: 'C', to: 'AB' },
            { id: 'M', kind: 'midpoint', of: ['A', 'C'] },
            { id: 'CH', kind: 'segment', from: 'C', to: 'H' },
          ],
        }),
      ],
    });
    const plan = prepare(ir);
    const dots = (t: number) =>
      (plan.evaluate(t).ops.filter((o) => o.op === 'ellipse') as EllipseOp[]).map((o) => [o.matrix[4], o.matrix[5]]);
    for (const [t, x] of [
      [0, 100],
      [1, 300],
      [1.5, 400],
    ] as const) {
      const [a, b, c, h, m] = dots(t);
      expect(a).toEqual([50, 300]);
      expect(b).toEqual([550, 300]);
      expect(c?.[0]).toBeCloseTo(x, 9);
      expect(h?.[0]).toBeCloseTo(x, 9);
      expect(h?.[1]).toBeCloseTo(300, 9);
      expect(m?.[0]).toBeCloseTo((50 + x) / 2, 9);
      expect(m?.[1]).toBeCloseTo(180, 9);
    }
  });
});
