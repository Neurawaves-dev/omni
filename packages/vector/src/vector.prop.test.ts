/**
 * P1 for every node type @omni/vector adds: random compositions of effects
 * (fx.* and adjust.*), masks, transitions, Lottie clips, draw nodes and path
 * booleans, nested in each other and over plain shapes, with animated props.
 * Evaluating a frame twice gives equal FrameStates, and rendering it gives
 * identical bytes cold, warm (after earlier frames, so the layer cache and the
 * draw node's image cache hit) and with a starved layer cache. Everything runs
 * under the purity guard.
 */
import { type Composition, composition, ellipse, group, keyframes, type NodeSpec, prepare, rect } from '@omni/core';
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
import { SQUARE } from '../test/fixtures.ts';
import { adjust, fx, lottie, mask, pathBool, transition } from './api.ts';
import { draw, type PaintFn } from './draw.ts';
import './index.ts';
import { lottieAsset } from './lottie.ts';
import { lutAsset, writeCube } from './lut.ts';
import { PATH_OPS } from './path/ops.ts';
import { TRANSITION_KINDS } from './transition/transition.ts';

const EFFECTS = ['grain', 'vignette', 'blur', 'glow', 'lut', 'chroma-key'] as const;
const TYPES = [
  ...EFFECTS.map((e) => `fx.${e}`),
  ...EFFECTS.map((e) => `adjust.${e}`),
  'mask',
  'transition',
  'lottie',
  'draw',
  'path.bool',
] as const;
type VectorType = (typeof TYPES)[number];

/** An animated number: a value at t = 0 and another from t = 0.6 on (so later frames are settled). */
type Anim = { k: [number, number] };
type Value =
  | number
  | string
  | boolean
  | null
  | readonly number[]
  | Anim
  | { shape: 'rect'; [k: string]: number | string };
type Leaf = {
  kind: 'rect' | 'ellipse';
  x: number | Anim;
  y: number;
  w: number;
  h: number;
  fill: string;
  opacity: number;
};
type Content =
  | { t: 'leaf'; leaf: Leaf }
  | { t: 'group'; leaves: Leaf[]; opacity: number; blend: 'normal' | 'multiply' | 'screen' }
  | { t: 'vector'; v: VectorSpec };
type VectorSpec = { type: VectorType; props: Record<string, Value>; content: Content[] };

const n = (min: number, max: number) => fc.integer({ min: min * 100, max: max * 100 }).map((v) => v / 100);
const anim = (min: number, max: number): fc.Arbitrary<number | Anim> =>
  fc.oneof(
    n(min, max),
    fc.tuple(n(min, max), n(min, max)).map((k): Anim => ({ k })),
  );
const color = fc.constantFrom('#ff5070', '#ffd060', '#203060', '#40c070', '#ffffff80', '#00ff00', '#000000');
const box = fc
  .record({ x: n(0, 120), y: n(0, 60), width: n(10, 100), height: n(10, 60) })
  .map((r) => ({ shape: 'rect' as const, ...r }));

const EFFECT_PROPS: Record<(typeof EFFECTS)[number], fc.Arbitrary<Record<string, Value>>> = {
  grain: fc.record({
    amount: anim(0, 0.4),
    size: n(0.5, 3),
    phase: fc.oneof(n(0, 9), fc.constant('frame')),
    mono: fc.boolean(),
  }),
  vignette: fc.record({
    amount: anim(0, 1),
    radius: n(0, 1),
    softness: n(0, 1),
    roundness: n(0, 1),
    center: fc.tuple(n(0, 1), n(0, 1)),
    color,
  }),
  blur: fc.record({ radius: anim(0, 6) }),
  glow: fc.record({ radius: anim(0, 8), intensity: n(0, 2), threshold: n(0, 0.9) }),
  lut: fc.record({ lut: fc.constant('grade'), intensity: anim(0, 1) }),
  'chroma-key': fc.record({
    key: fc.constantFrom('#00ff00', '#ff5070'),
    similarity: n(0, 0.5),
    smoothness: n(0, 0.3),
    spill: n(0, 1),
  }),
};

function propsFor(type: VectorType): fc.Arbitrary<Record<string, Value>> {
  const opacity = fc.oneof(fc.constant(1), n(0.3, 1));
  const withOpacity = (props: fc.Arbitrary<Record<string, Value>>) =>
    fc.tuple(props, opacity).map(([p, o]) => ({ ...p, opacity: o }));
  if (type.startsWith('fx.')) {
    const effect = EFFECT_PROPS[type.slice(3) as (typeof EFFECTS)[number]];
    return fc
      .tuple(withOpacity(effect), fc.option(box, { nil: null }))
      .map(([p, clip]) => (clip === null ? p : { ...p, clip }));
  }
  if (type.startsWith('adjust.')) {
    const effect = EFFECT_PROPS[type.slice(7) as (typeof EFFECTS)[number]];
    return fc.tuple(withOpacity(effect), fc.option(box, { nil: null })).map(([p, region]) => ({ ...p, region }));
  }
  switch (type) {
    case 'mask':
      return withOpacity(fc.record({ mode: fc.constantFrom('alpha', 'luma'), invert: fc.boolean(), feather: n(0, 4) }));
    case 'transition':
      return withOpacity(
        fc.record({
          kind: fc.constantFrom(...TRANSITION_KINDS),
          progress: anim(0, 1),
          angle: n(-180, 180),
          softness: n(0, 0.5),
          amount: n(0, 0.6),
          shape: fc.constantFrom('circle', 'square', 'diamond', 'star', 'path'),
          origin: fc.tuple(n(0, 1), n(0, 1)),
        }),
      );
    case 'lottie':
      return withOpacity(
        fc.record({ frame: anim(0, 60), width: fc.option(n(20, 120), { nil: null }), x: n(20, 140), y: n(20, 70) }),
      );
    case 'draw':
      return withOpacity(
        fc.record({
          x: anim(20, 140),
          y: n(20, 70),
          w: n(10, 100),
          h: n(10, 60),
          rotation: n(0, 45),
          byFrame: fc.boolean(),
          k: anim(0, 5),
        }),
      );
    case 'path.bool':
      return withOpacity(
        fc.record({
          op: fc.constantFrom(...PATH_OPS),
          morph: fc.boolean(),
          bx: n(-30, 30),
          x: n(40, 120),
          y: n(20, 70),
          fill: color,
        }),
      );
  }
  throw new Error(type);
}

const leafArb: fc.Arbitrary<Leaf> = fc.record({
  kind: fc.constantFrom('rect', 'ellipse'),
  x: anim(0, 160),
  y: n(0, 90),
  w: n(8, 120),
  h: n(8, 80),
  fill: color,
  opacity: n(0.3, 1),
});
const plainContent: fc.Arbitrary<Content> = fc.oneof(
  leafArb.map((leaf): Content => ({ t: 'leaf', leaf })),
  fc
    .record({
      leaves: fc.array(leafArb, { minLength: 1, maxLength: 3 }),
      opacity: n(0.5, 1),
      blend: fc.constantFrom('normal', 'normal', 'multiply', 'screen'),
    })
    .map((g): Content => ({ t: 'group', ...g })),
);

function vectorArb(content: fc.Arbitrary<Content>): fc.Arbitrary<Content> {
  return fc.constantFrom(...TYPES).chain((type) => {
    const pair = type === 'mask' || type === 'transition';
    return fc
      .record({
        props: propsFor(type),
        content: fc.array(content, { minLength: pair ? 2 : type.startsWith('fx.') ? 1 : 0, maxLength: 2 }),
      })
      .map(({ props, content: kids }): Content => ({ t: 'vector', v: { type, props, content: kids } }));
  });
}

const level1 = vectorArb(plainContent);
const level2 = vectorArb(fc.oneof(plainContent, level1));
const sceneArb = fc.record({
  backdrop: fc.boolean(),
  roots: fc.array(fc.oneof(level1, level2), { minLength: 1, maxLength: 2 }),
});

const SKSL = `
uniform float k;
uniform float2 size;
half4 main(float2 xy) {
  return half4(half(fract(xy.x / size.x + k * 0.1)), half(fract(xy.y / size.y)), 0.5, 1.0);
}`;

const PAINT: PaintFn = (canvas, ctx) => {
  const { ck, bounds } = ctx;
  const shader = ctx.shader(SKSL, { k: ctx.deps as number, size: [bounds.width, bounds.height] });
  const paint = new ck.Paint();
  paint.setShader(shader);
  canvas.drawRect(ck.XYWHRect(bounds.x, bounds.y, bounds.width, bounds.height), paint);
  paint.delete();
  shader.delete();
};

const SQ = 'M -20 -20 L 20 -20 L 20 20 L -20 20 Z';
const DIA = 'M 0 -26 L 26 0 L 0 26 L -26 0 Z';
const hexAt = (cx: number): string => {
  const pts = Array.from({ length: 6 }, (_, i) => {
    const a = (i * Math.PI) / 3;
    return `${(cx + 18 * Math.cos(a)).toFixed(2)} ${(18 * Math.sin(a)).toFixed(2)}`;
  });
  return `M ${pts.join(' L ')} Z`;
};

const isAnim = (v: unknown): v is Anim => typeof v === 'object' && v !== null && 'k' in v;
const resolve = (v: Value | undefined): unknown =>
  isAnim(v)
    ? keyframes([
        [0, v.k[0]],
        [0.6, v.k[1]],
      ])
    : v === 'frame'
      ? (ctx: { frame: number }) => ctx.frame
      : v;

/** Turns a spec into nodes with unique ids; draw node ids include the run number, so each run starts cold. */
class Builder {
  #next = 0;
  readonly types = new Set<VectorType>();
  readonly run: number;
  constructor(run: number) {
    this.run = run;
  }

  id(prefix = 'n'): string {
    return `${prefix}${this.#next++}`;
  }

  leaf(l: Leaf): NodeSpec {
    const input = {
      id: this.id(),
      x: resolve(l.x) as number,
      y: l.y,
      width: l.w,
      height: l.h,
      fill: l.fill,
      opacity: l.opacity,
    };
    return l.kind === 'rect' ? rect(input) : ellipse(input);
  }

  content(c: Content): NodeSpec {
    if (c.t === 'leaf') return this.leaf(c.leaf);
    if (c.t === 'group') {
      return group({
        id: this.id(),
        opacity: c.opacity,
        blend: c.blend,
        children: c.leaves.map((l) => this.leaf(l)),
      });
    }
    return this.vector(c.v);
  }

  vector(v: VectorSpec): NodeSpec {
    this.types.add(v.type);
    const kids = v.content.map((c) => this.content(c));
    const p: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(v.props)) p[key] = resolve(value);
    const id = this.id();
    const after = (node: NodeSpec): NodeSpec => group({ id: this.id(), children: [...kids, node] });
    if (v.type.startsWith('fx.')) return fx(v.type.slice(3), { ...p, id, children: kids });
    if (v.type.startsWith('adjust.')) return after(adjust(v.type.slice(7), { ...p, id }));
    switch (v.type) {
      case 'mask':
        return mask(kids[0] as NodeSpec, kids[1] as NodeSpec, { ...p, id } as never);
      case 'transition':
        return transition(
          kids[0] as NodeSpec,
          kids[1] as NodeSpec,
          {
            ...p,
            id,
            ...(p.shape === 'path' ? { shapePath: 'M -1 -1 L 1 -0.5 L 0 1 Z' } : {}),
          } as never,
        );
      case 'lottie':
        return after(lottie({ ...p, id, asset: 'clip' } as never));
      case 'draw': {
        const { w, h, byFrame, k, ...rest } = p as { w: number; h: number; byFrame: boolean; k: unknown };
        return after(
          draw({
            ...(rest as object),
            id: `d${this.run}x${id}`,
            bounds: { width: w, height: h },
            deps: byFrame ? ({ frame }) => Math.floor(frame / 3) : (k as never),
            paint: PAINT,
          }),
        );
      }
      case 'path.bool': {
        const { morph, bx, ...rest } = p as { morph: boolean; bx: number };
        const a = morph
          ? keyframes([
              [0, SQ],
              [0.6, DIA],
            ])
          : SQ;
        return after(pathBool({ ...(rest as object), id, a, b: hexAt(bx) } as never));
      }
    }
    throw new Error(v.type);
  }
}

const ASSETS: Composition['assets'] = {
  clip: lottieAsset(SQUARE),
  grade: lutAsset(writeCube('swap', 5, (r, g, b) => [b, g, r])),
};

function build(spec: { backdrop: boolean; roots: Content[] }, b: Builder): Composition {
  const roots = spec.roots.map((c) => b.content(c));
  const backdrop = rect({ id: 'backdrop', x: 80, y: 45, width: 160, height: 90, fill: '#334455' });
  return composition({
    id: 'p1',
    width: 160,
    height: 90,
    fps: 10,
    duration: 1,
    assets: ASSETS,
    children: spec.backdrop ? [backdrop, ...roots] : roots,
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

describe('P1 for the vector node types (property)', () => {
  it('evaluates to equal FrameStates and renders identical bytes cold, warm and with a starved cache', () => {
    const tally = { runs: 0, errors: 0, layered: 0 };
    const seen = new Map<VectorType, number>();
    checkProperty(
      fc.property(sceneArb, fc.nat(), fc.boolean(), fc.boolean(), (spec, pick, ignoreCost, transparent) => {
        const builder = new Builder(tally.runs);
        const ir = build(spec, builder);
        const frame = pick % ir.durationFrames;
        const t = frame / 10;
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
          if (expected.startsWith('error') || state.startsWith('error')) tally.errors++;
          if ((warm.stats.cache?.hits ?? 0) + (warm.stats.cache?.misses ?? 0) > 0) tally.layered++;
          for (const type of builder.types) seen.set(type, (seen.get(type) ?? 0) + 1);
        } finally {
          cold.dispose();
          warm.dispose();
          starved.dispose();
        }
      }),
    );
    // Guard against a vacuous pass: real frames, layers in use, and every node type drawn many times.
    expect(tally.errors / tally.runs).toBeLessThan(0.05);
    expect(tally.layered / tally.runs).toBeGreaterThan(0.05);
    for (const type of TYPES) expect(seen.get(type) ?? 0, type).toBeGreaterThanOrEqual(10);
  });
});
