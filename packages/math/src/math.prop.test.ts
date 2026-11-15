/**
 * P1 for every node type @omni/math adds (tex, geometry, plot.axes, plot.grid,
 * plot.numberline, plot.function, plot.parametric, plot.implicit, plot.field):
 * random compositions with animated props (TeX morphs between random
 * expressions, constructions whose free points move, plots whose parameters
 * and draw-on progress change), sometimes inside a translucent group so they
 * become cached layers. Evaluating a frame twice gives equal FrameStates, and
 * rendering it gives identical bytes cold, warm (after earlier frames) and
 * with a starved layer cache. Everything runs under the purity guard, and the
 * random TeX means most expressions are converted by MathJax for the first
 * time inside the guard.
 */
import { type Composition, composition, group, keyframes, type NodeSpec, prepare, rect } from '@omni/core';
import { withPurityGuard } from '@omni/core/test-utils';
import {
  createNodeBackend,
  FrameRenderer,
  type FrameRendererOptions,
  frameHash,
  type NodeRasterBackend,
} from '@omni/render';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkProperty } from '../../core/test/property.ts';
import { axes, geometry, grid, implicitCurve, numberLine, parametric, plotFunction, tex, vectorField } from './api.ts';
import type { Element } from './geometry/construct.ts';
import './index.ts';

const TYPES = [
  'tex',
  'geometry',
  'plot.axes',
  'plot.grid',
  'plot.numberline',
  'plot.function',
  'plot.parametric',
  'plot.implicit',
  'plot.field',
] as const;
type MathType = (typeof TYPES)[number];

const n = (min: number, max: number) =>
  fc.integer({ min: Math.round(min * 100), max: Math.round(max * 100) }).map((v) => v / 100);
/** A value at t = 0 and another from t = 0.6 on, or a constant. */
const anim = <T>(arb: fc.Arbitrary<T>) =>
  fc.oneof(
    arb,
    fc.tuple(arb, arb).map(([a, b]) => ({ k: [a, b] as [T, T] })),
  );
const resolve = (v: unknown): unknown =>
  typeof v === 'object' && v !== null && 'k' in v
    ? keyframes([
        [0, (v as { k: [unknown, unknown] }).k[0] as never],
        [0.6, (v as { k: [unknown, unknown] }).k[1] as never, 'linear'],
      ])
    : v;
const color = fc.constantFrom('#ff5070', '#ffd060', '#203060', '#40c070', '#ffffff', '#ffffff80');

const ATOMS = [
  'x',
  'y',
  'a',
  'b',
  '2',
  '3',
  'n',
  '\\alpha',
  '\\pi',
  '\\theta',
  '\\mathbb{R}',
  '\\infty',
  '\\mathcal{L}',
];
const texArb: fc.Arbitrary<string> = fc.letrec<{ e: string }>((tie) => ({
  e: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    fc.constantFrom(...ATOMS),
    fc
      .tuple(tie('e'), tie('e'), fc.constantFrom('+', '-', '=', '\\cdot', '\\le'))
      .map(([a, b, op]) => `${a} ${op} ${b}`),
    fc.tuple(tie('e'), tie('e')).map(([a, b]) => `\\frac{${a}}{${b}}`),
    fc.tuple(tie('e'), fc.constantFrom('2', 'n', '-1')).map(([a, p]) => `{${a}}^{${p}}`),
    tie('e').map((a) => `\\sqrt{${a}}`),
    fc.tuple(fc.constantFrom('t1', 't2'), tie('e')).map(([id, a]) => `{{${id}: ${a}}}`),
  ),
})).e;

const frameArb = fc.record({
  x: n(40, 120),
  y: n(25, 65),
  width: n(60, 150),
  height: n(40, 90),
  xRange: fc.constantFrom([-3, 3], [-6.3, 6.3], [0, 4]),
  yRange: fc.constantFrom([-2, 2], [-4, 4], [-1, 3]),
});

const ELEMENT_MENU: Element[] = [
  { id: 'AB', kind: 'segment', from: 'A', to: 'B', label: 'c', marks: 1 },
  { id: 'BC', kind: 'segment', from: 'B', to: 'C', dash: [4, 3] },
  { id: 'AC', kind: 'line', through: ['A', 'C'] },
  { id: 'M', kind: 'midpoint', of: ['A', 'B'], label: 'M' },
  { id: 'circ', kind: 'circle', center: 'A', through: 'C' },
  { id: 'H', kind: 'foot', from: 'C', to: 'AB', label: 'H' },
  { id: 'perp', kind: 'perpendicular', through: 'C', to: 'AB' },
  { id: 'par', kind: 'parallel', through: 'C', to: 'AB' },
  { id: 'X', kind: 'intersection', of: ['AC', 'circ'], which: 1 },
  { id: 'tan', kind: 'tangent', to: 'circ', through: 'B' },
  { id: 'ang', kind: 'angle', at: 'B', from: 'A', to: 'C', label: '\\beta', marks: 2 },
  { id: 'tri', kind: 'polygon', points: ['A', 'B', 'C'], fill: '#40c07055' },
  { id: 'arc', kind: 'arc', center: 'B', radius: 14, start: 0, end: 'ax' },
  { id: 'E', kind: 'point', on: 'circ', t: 0.3, label: 'E' },
];
/** Elements that need another menu element first. */
const NEEDS: Record<string, string[]> = {
  H: ['AB'],
  perp: ['AB'],
  par: ['AB'],
  X: ['AC', 'circ'],
  tan: ['circ'],
  E: ['circ'],
};

type Spec = { type: MathType; props: Record<string, unknown> };

function specArb(type: MathType): fc.Arbitrary<Spec> {
  const opacity = fc.oneof(fc.constant(1), n(0.4, 1));
  const wrap = (props: fc.Arbitrary<Record<string, unknown>>) =>
    fc.tuple(props, opacity).map(([p, o]): Spec => ({ type, props: { ...p, opacity: o } }));
  switch (type) {
    case 'tex':
      return wrap(
        fc.record({
          tex: fc.oneof(
            texArb,
            fc.tuple(texArb, texArb).map(([a, b]) => ({ k: [a, b] })),
          ),
          x: n(30, 130),
          y: n(20, 70),
          size: anim(n(8, 30)),
          fill: color,
          colors: fc.oneof(
            fc.constant({}),
            color.map((c) => ({ t1: c })),
          ),
          unmatched: fc.constantFrom('fade', 'scale'),
          anchorX: n(0, 1),
          stroke: fc.option(color, { nil: null }),
          strokeWidth: n(0.5, 2),
        }),
      );
    case 'geometry':
      return wrap(
        fc.record({
          values: anim(fc.record({ cx: n(10, 150), cy: n(10, 80), ax: n(30, 300) })),
          picks: fc.subarray(ELEMENT_MENU.map((e) => e.id)),
          build: fc.option(anim(n(0, 12)), { nil: null }),
          labelSize: n(8, 16),
          stroke: color,
          strokeWidth: n(1, 3),
          pointRadius: n(1, 4),
          bx: n(60, 150),
        }),
      );
    case 'plot.axes':
      return wrap(
        fc
          .tuple(
            frameArb,
            fc.record({
              labels: fc.boolean(),
              arrows: fc.boolean(),
              draw: anim(n(0, 1)),
              labelSize: n(6, 12),
              xLabel: fc.constantFrom('', 'x', 't'),
            }),
          )
          .map(([f, p]) => ({ ...f, ...p })),
      );
    case 'plot.grid':
      return wrap(
        fc
          .tuple(
            frameArb,
            fc.record({ subdivisions: fc.integer({ min: 0, max: 2 }), draw: anim(n(0, 1)), stroke: color }),
          )
          .map(([f, p]) => ({ ...f, ...p })),
      );
    case 'plot.numberline':
      return wrap(
        fc.record({
          x: n(40, 120),
          y: n(20, 70),
          length: n(60, 150),
          range: fc.constantFrom([-3, 3], [0, 10], [-1, 1]),
          step: fc.constantFrom(0, 1, 0.5),
          marks: fc.array(n(-3, 10), { maxLength: 3 }),
          labelSize: n(6, 12),
          draw: anim(n(0, 1)),
        }),
      );
    case 'plot.function':
      return wrap(
        fc
          .tuple(
            frameArb,
            fc.record({
              fn: fc.constantFrom('sin(a*x)', 'tan(x)', '1/x', 'x^2 - a', 'floor(x)', 'sqrt(x) * a', 'exp(-x^2) * a'),
              values: anim(fc.record({ a: n(0.5, 3) })),
              draw: anim(n(0, 1)),
              stroke: color,
              strokeWidth: n(1, 3),
              tangent: fc.option(anim(n(-2, 2)), { nil: null }),
              tangentLength: n(20, 60),
              samples: fc.constantFrom(16, 64),
            }),
          )
          .map(([f, p]) => ({ ...f, ...p })),
      );
    case 'plot.parametric':
      return wrap(
        fc
          .tuple(
            frameArb,
            fc.record({
              pair: fc.constantFrom(['a*cos(t)', 'sin(2t)'], ['t*cos(t)/4', 't*sin(t)/4'], ['tan(t)', 'cos(t)']),
              values: anim(fc.record({ a: n(0.5, 2) })),
              draw: anim(n(0, 1)),
              stroke: color,
            }),
          )
          .map(([f, { pair, ...p }]) => ({ ...f, ...p, xt: pair[0], yt: pair[1] })),
      );
    case 'plot.implicit':
      return wrap(
        fc
          .tuple(
            frameArb,
            fc.record({
              fn: fc.constantFrom('x^2 + y^2 - a', 'x*y - a', 'sin(3x) - y*a', 'max(abs(x), abs(y)) - a'),
              values: anim(fc.record({ a: n(0.3, 2) })),
              resolution: fc.integer({ min: 8, max: 40 }),
              draw: anim(n(0, 1)),
              stroke: color,
            }),
          )
          .map(([f, p]) => ({ ...f, ...p })),
      );
    case 'plot.field':
      return wrap(
        fc
          .tuple(
            frameArb,
            fc.record({
              pair: fc.constantFrom(['-y', 'x'], ['x', 'y'], ['sin(y)', 'a*cos(x)']),
              values: anim(fc.record({ a: n(0.5, 2) })),
              spacing: n(14, 40),
              length: n(6, 20),
              normalize: fc.boolean(),
              draw: anim(n(0, 1)),
            }),
          )
          .map(([f, { pair, ...p }]) => ({ ...f, ...p, fx: pair[0], fy: pair[1] })),
      );
  }
}

const sceneArb = fc.record({
  backdrop: fc.boolean(),
  specs: fc.array(fc.constantFrom(...TYPES).chain(specArb), { minLength: 1, maxLength: 3 }),
  layered: fc.option(n(0.4, 0.95), { nil: null }),
});

function nodeOf(spec: Spec, id: string): NodeSpec {
  const p: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(spec.props)) p[k] = resolve(v);
  switch (spec.type) {
    case 'tex':
      return tex({ ...p, id } as never);
    case 'geometry': {
      const { picks, bx, ...rest } = p as { picks: string[]; bx: number };
      const chosen = new Set(picks);
      for (const pick of picks) for (const need of NEEDS[pick] ?? []) chosen.add(need);
      const elements: Element[] = [
        { id: 'A', kind: 'point', at: [20, 75], label: 'A' },
        { id: 'B', kind: 'point', at: [bx, 70], label: 'B' },
        { id: 'C', kind: 'point', at: ['cx', 'cy'], label: 'C' },
        ...ELEMENT_MENU.filter((e) => chosen.has(e.id)),
      ];
      return geometry({ ...rest, id, elements, extent: [0, 0, 160, 90] } as never);
    }
    case 'plot.axes':
      return axes({ ...p, id } as never);
    case 'plot.grid':
      return grid({ ...p, id } as never);
    case 'plot.numberline':
      return numberLine({ ...p, id } as never);
    case 'plot.function':
      return plotFunction({ ...p, id } as never);
    case 'plot.parametric':
      return parametric({ ...p, id } as never);
    case 'plot.implicit':
      return implicitCurve({ ...p, id } as never);
    case 'plot.field':
      return vectorField({ ...p, id } as never);
  }
}

function build(scene: { backdrop: boolean; specs: Spec[]; layered: number | null }): Composition {
  const nodes = scene.specs.map((s, i) => nodeOf(s, `m${i}`));
  const content = scene.layered === null ? nodes : [group({ id: 'layer', opacity: scene.layered, children: nodes })];
  const backdrop = rect({ id: 'backdrop', x: 80, y: 45, width: 160, height: 90, fill: '#334455' });
  return composition({
    id: 'p1',
    width: 160,
    height: 90,
    fps: 10,
    duration: 1,
    children: scene.backdrop ? [backdrop, ...content] : content,
  });
}

let backend: NodeRasterBackend;
beforeAll(async () => {
  backend = await createNodeBackend();
});
afterAll(() => backend.dispose());

const codeOf = (error: unknown) => `error ${(error as { code?: string }).code ?? (error as Error).message}`;

function rendered(renderer: FrameRenderer, frame: number): string {
  try {
    return frameHash(withPurityGuard(() => renderer.render(frame)));
  } catch (error) {
    return codeOf(error);
  }
}

function evaluated(ir: Composition, t: number): string {
  try {
    return JSON.stringify(withPurityGuard(() => prepare(ir).evaluate(t)));
  } catch (error) {
    return codeOf(error);
  }
}

describe('P1 for the math node types (property)', () => {
  it('evaluates to equal FrameStates and renders identical bytes cold, warm and with a starved cache', () => {
    const tally = { runs: 0, errors: 0, layered: 0 };
    const seen = new Map<MathType, number>();
    const errors = new Map<string, number>();
    checkProperty(
      fc.property(sceneArb, fc.nat(), fc.boolean(), fc.boolean(), (scene, pick, ignoreCost, transparent) => {
        const ir = build(scene);
        const frame = pick % ir.durationFrames;
        const t = frame / 10;
        // The frame is evaluated first under the guard: random TeX is converted here for the first time.
        const state = evaluated(ir, t);
        expect(evaluated(ir, t)).toBe(state);
        const base: FrameRendererOptions = { width: 128, height: 72, background: transparent ? null : '#101820' };
        const cold = new FrameRenderer(ir, backend, false, { ...base, layerCache: { ignoreCost } });
        const warm = new FrameRenderer(ir, backend, false, { ...base, layerCache: { ignoreCost } });
        const starved = new FrameRenderer(ir, backend, false, { ...base, layerCache: { ignoreCost, maxBytes: 4096 } });
        try {
          const expected = rendered(cold, frame);
          for (const renderer of [warm, starved]) {
            for (const before of [frame - 2, frame - 1]) if (before >= 0) rendered(renderer, before);
            expect(rendered(renderer, frame)).toBe(expected);
            expect(rendered(renderer, frame)).toBe(expected);
          }
          expect(rendered(cold, frame)).toBe(expected);
          tally.runs++;
          for (const r of [expected, state]) if (r.startsWith('error')) errors.set(r, (errors.get(r) ?? 0) + 1);
          if (expected.startsWith('error') || state.startsWith('error')) tally.errors++;
          if ((warm.stats.cache?.hits ?? 0) + (warm.stats.cache?.misses ?? 0) > 0) tally.layered++;
          for (const s of scene.specs) seen.set(s.type, (seen.get(s.type) ?? 0) + 1);
        } finally {
          cold.dispose();
          warm.dispose();
          starved.dispose();
        }
      }),
    );
    // Guard against a vacuous pass: real frames, layers in use, and every node type drawn many times.
    expect(tally.errors / tally.runs, JSON.stringify([...errors])).toBeLessThan(0.05);
    expect(tally.layered / tally.runs).toBeGreaterThan(0.05);
    for (const type of TYPES) expect(seen.get(type) ?? 0, type).toBeGreaterThanOrEqual(20);
    process.stdout.write(`P1 math: ${JSON.stringify({ ...tally, seen: Object.fromEntries(seen) })}\n`);
  });
});
