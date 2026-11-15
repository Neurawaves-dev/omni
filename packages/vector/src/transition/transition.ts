/**
 * The `transition` node: two children, the scene that leaves and the scene
 * that arrives, and a `progress` from 0 (only the first shows) to 1 (only
 * the second). Kinds: crossfade, wipe (soft edge, any angle), push, zoom and
 * shape (a circle, square, diamond, star or any path grows from a point and
 * reveals the second scene). Animate `progress` with any easing.
 */
import { enumOf, NON_NEGATIVE, type NodeTypeDef, NUMBER, STRING, UNIT } from '@omni/core';
import type { Box, DrawEnv, ScopeDrawer } from '@omni/render';
import type { Image } from 'canvaskit-wasm';
import { vectorError } from '../errors.ts';
import { type Contour, contourBounds, flattenContour, parsePath } from '../path/data.ts';
import { deviceFrame, drawShaderOver, frameSizeOf, imageShader, packUniforms, runtimeEffect } from '../skia.ts';
import { CROSSFADE, PUSH, WIPE, ZOOM } from './programs.ts';

export const TRANSITION_KINDS = ['crossfade', 'wipe', 'push', 'zoom', 'shape'] as const;
export type TransitionKind = (typeof TRANSITION_KINDS)[number];

export const SHAPES = ['circle', 'square', 'diamond', 'star', 'path'] as const;
export type RevealShape = (typeof SHAPES)[number];

/** What a transition's op data holds. */
export type TransitionData = {
  kind: TransitionKind;
  progress: number;
  /** Unit direction of travel (wipe and push). */
  dir: [number, number];
  softness: number;
  amount: number;
  shape: RevealShape;
  /** Path data for shape "path". */
  d: string;
  /** Where a shape reveal starts, as fractions of the frame. */
  origin: [number, number];
  size: [number, number];
};

const snap = (v: number): number => (Math.abs(v) < 1e-12 ? 0 : v);

const star = (): string => {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 1 : 0.5;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return `M${pts.map(([x, y]) => `${x.toFixed(5)} ${y.toFixed(5)}`).join('L')}Z`;
};

const BUILTIN_SHAPES: Record<Exclude<RevealShape, 'path'>, string> = {
  circle: 'M1 0A1 1 0 1 1-1 0A1 1 0 1 1 1 0Z',
  square: 'M-1-1H1V1H-1Z',
  diamond: 'M0-1L1 0L0 1L-1 0Z',
  star: star(),
};

/** Smallest distance from `center` to the outline of the contours: how big a shape must grow to cover that radius everywhere. */
function inradius(contours: readonly Contour[], center: [number, number]): number {
  let best = Number.POSITIVE_INFINITY;
  for (const contour of contours) {
    const pts = flattenContour(contour, 24);
    for (let i = 0; i + 1 < pts.length; i++) {
      const [x0, y0] = pts[i] as [number, number];
      const [x1, y1] = pts[i + 1] as [number, number];
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((center[0] - x0) * dx + (center[1] - y0) * dy) / len2));
      best = Math.min(best, Math.hypot(center[0] - (x0 + t * dx), center[1] - (y0 + t * dy)));
    }
  }
  return best;
}

type Shape = { d: string; center: [number, number]; radius: number };
const shapes = new Map<string, Shape>();

function shapeFor(data: TransitionData): Shape {
  const d = data.shape === 'path' ? data.d : BUILTIN_SHAPES[data.shape];
  const known = shapes.get(d);
  if (known !== undefined) return known;
  const contours = parsePath(d);
  const bounds = contourBounds(contours);
  if (bounds === null)
    throw vectorError('OMNI_VECTOR_BAD_PATH', 'A shape reveal needs a path with at least one segment.');
  const center: [number, number] = [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2];
  const made = { d, center, radius: Math.max(inradius(contours, center), 1e-6) };
  shapes.set(d, made);
  if (shapes.size > 64) shapes.delete(shapes.keys().next().value as string);
  return made;
}

const PROGRAMS: Record<Exclude<TransitionKind, 'shape'>, { sksl: string; filter: 'nearest' | 'linear' }> = {
  crossfade: { sksl: CROSSFADE, filter: 'nearest' },
  wipe: { sksl: WIPE, filter: 'nearest' },
  push: { sksl: PUSH, filter: 'nearest' },
  zoom: { sksl: ZOOM, filter: 'linear' },
};

function drawShapeReveal(env: DrawEnv, data: TransitionData, from: Image, to: Image, box: Box): void {
  const { ck, canvas } = env;
  const frame = deviceFrame(env, data.size);
  const ox = frame.l + data.origin[0] * frame.w;
  const oy = frame.t + data.origin[1] * frame.h;
  const reach = Math.max(
    ...[
      [frame.l, frame.t],
      [frame.l + frame.w, frame.t],
      [frame.l, frame.t + frame.h],
      [frame.l + frame.w, frame.t + frame.h],
    ].map(([x, y]) => Math.hypot((x as number) - ox, (y as number) - oy)),
  );
  const shape = shapeFor(data);
  const scale = (data.progress * reach) / shape.radius;
  const path = ck.Path.MakeFromSVGString(shape.d);
  if (path === null) throw vectorError('OMNI_VECTOR_BAD_PATH', 'A shape reveal path did not parse.');
  const builder = new ck.PathBuilder(path);
  // The shape's center goes to the origin point; one matrix, so the clip is exact and the image keeps an identity transform.
  builder.transform([scale, 0, ox - shape.center[0] * scale, 0, scale, oy - shape.center[1] * scale, 0, 0, 1]);
  const clip = builder.detachAndDelete();
  path.delete();
  // Inside the shape the second scene replaces the first (Src), in a layer so the backdrop is never touched.
  const replace = new ck.Paint();
  replace.setBlendMode(ck.BlendMode.Src);
  canvas.saveLayer(undefined, Float32Array.of(box.l, box.t, box.r, box.b));
  canvas.drawImage(from, box.l, box.t, null);
  canvas.clipPath(clip, ck.ClipOp.Intersect, true);
  canvas.drawImage(to, box.l, box.t, replace);
  canvas.restore();
  replace.delete();
  clip.delete();
}

export const transitionDrawer: ScopeDrawer = {
  kind: 'transition',
  extent: (env, fx) => {
    const f = deviceFrame(env, frameSizeOf(fx.data));
    return { l: f.l, t: f.t, r: f.l + f.w, b: f.t + f.h };
  },
  draw(env, fx, { images, box }) {
    const data = fx.data as unknown as TransitionData;
    if (images.length !== 2) {
      throw vectorError(
        'OMNI_VECTOR_BAD_TRANSITION',
        `A transition needs exactly two children (from, to); this one has ${images.length}.`,
      );
    }
    const [from, to] = images as [Image, Image];
    if (!(data.progress > 0)) {
      env.canvas.drawImage(from, box.l, box.t, null);
      return;
    }
    if (data.progress >= 1) {
      env.canvas.drawImage(to, box.l, box.t, null);
      return;
    }
    if (data.kind === 'shape') {
      drawShapeReveal(env, data, from, to, box);
      return;
    }
    const { ck } = env;
    const { sksl, filter } = PROGRAMS[data.kind];
    const program = runtimeEffect(ck, sksl);
    const frame = deviceFrame(env, data.size);
    const uniforms = packUniforms(program, {
      progress: data.progress,
      softness: data.softness,
      amount: data.amount,
      dir: data.dir,
      u_frame: [frame.l - box.l, frame.t - box.t, frame.w, frame.h],
    });
    const children = [imageShader(ck, from, filter), imageShader(ck, to, filter)];
    const shader = program.makeShaderWithChildren(uniforms, children);
    drawShaderOver(env, shader, box);
    shader.delete();
    for (const child of children) child.delete();
  },
};

export const transitionNode: NodeTypeDef = {
  type: 'transition',
  doc: 'Two children: the scene that leaves and the scene that arrives. `progress` 0 shows only the first, 1 only the second.',
  props: {
    kind: { type: enumOf(...TRANSITION_KINDS), default: 'crossfade' },
    progress: {
      type: UNIT,
      default: 0,
      doc: 'How far the transition has run, 0 to 1. Animate it (with an easing) to play the transition.',
    },
    angle: {
      type: NUMBER,
      default: 0,
      doc: 'Direction of travel for wipe and push, in degrees clockwise from left-to-right (90 is top to bottom).',
    },
    softness: {
      type: { kind: 'number', min: 0, max: 1 },
      default: 0.15,
      doc: 'Width of a wipe edge as a fraction of the frame.',
    },
    amount: { type: NON_NEGATIVE, default: 0.25, doc: 'How far a zoom scales: 0.25 is 25 percent.' },
    shape: { type: enumOf(...SHAPES), default: 'circle', doc: 'The shape of a shape reveal.' },
    shapePath: { type: STRING, default: '', doc: 'Path data for shape "path"; it grows from its bounding-box center.' },
    origin: {
      type: { kind: 'numbers' },
      default: [0.5, 0.5],
      doc: 'Where a shape reveal starts, as fractions of the frame: [x, y].',
    },
  },
  scope: (ctx) => {
    const angle = ((ctx.props.angle as number) * Math.PI) / 180;
    const origin = ctx.props.origin as number[];
    const shape = ctx.props.shape as RevealShape;
    const data: TransitionData = {
      kind: ctx.props.kind as TransitionKind,
      progress: ctx.props.progress as number,
      dir: [snap(Math.cos(angle)), snap(Math.sin(angle))],
      softness: ctx.props.softness as number,
      amount: ctx.props.amount as number,
      shape,
      d: shape === 'path' ? (ctx.props.shapePath as string) : '',
      origin: [origin[0] ?? 0.5, origin[1] ?? 0.5],
      size: [ctx.width, ctx.height],
    };
    return { kind: 'transition', data: data as never, mode: 'split' };
  },
};
