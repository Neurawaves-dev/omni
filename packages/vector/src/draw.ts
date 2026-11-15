/**
 * The inline raw draw node: `draw({ id, bounds, deps, paint })` runs your
 * function against the CanvasKit canvas, in the node's local space.
 *
 * - `paint(canvas, ctx)` must be a pure function of the canvas, `ctx` and
 *   `ctx.deps`. It runs under the purity guard (no clock, no unseeded
 *   randomness, no timers), clipped to `bounds`.
 * - The node renders into an image of its device box, and that image is
 *   cached by the node's declared `deps`, `bounds` and device transform:
 *   frames whose deps are equal run `paint` once. Time reaches `paint` only
 *   through deps, for example `deps: ({ t }) => ({ t })`.
 * - Drawing goes through the image whether or not it was cached, so the
 *   frame bytes never depend on cache state.
 * - Functions do not travel in the IR: build the composition with `draw()` in
 *   the module that renders it. The paint is found again by `id` and the
 *   hash of its source, so ids must be unique in a process and anything the
 *   function closes over that can change must go through `deps`.
 *
 * The node is a scope with no inputs (a "split" scope with no children), so
 * the renderer hands it an identity canvas to blit the image onto, and applies
 * the node's opacity, blend mode and clip around it as for any group.
 */
import {
  type Animatable,
  blake3Hex,
  type CommonProps,
  type Json,
  type NodeInput,
  type NodeSpec,
  type NodeTypeDef,
  node,
  STRING,
} from '@omni/core';
import { withPurityGuard } from '@omni/core/test-utils';
import type { DrawEnv, ScopeDrawer } from '@omni/render';
import type { Canvas, CanvasKit, Image, Shader } from 'canvaskit-wasm';
import { vectorError } from './errors.ts';
import { packUniforms, renderToImage, runtimeEffect } from './skia.ts';

/** What `paint` receives next to the canvas. */
export type DrawContext = {
  ck: CanvasKit;
  /** The node's local rectangle; drawing outside it is clipped. */
  bounds: { x: number; y: number; width: number; height: number };
  /** The resolved `deps` of this frame. */
  deps: Json;
  /** Device pixels per local unit, horizontally and vertically. */
  scale: [number, number];
  /** An SkSL runtime effect (compiled once) as a shader, with its uniforms by name and its child shaders. */
  shader(
    sksl: string,
    uniforms?: Readonly<Record<string, number | readonly number[]>>,
    children?: readonly Shader[],
  ): Shader;
};

export type PaintFn = (canvas: Canvas, ctx: DrawContext) => void;

export type DrawInput = Omit<NodeInput, 'id' | 'children'> &
  CommonProps & {
    /** Required: paints are found again by id. */
    id: string;
    /** The local rectangle the node covers. Without x and y it is centered on the origin. */
    bounds: { x?: number; y?: number; width: number; height: number };
    /** Everything the paint depends on besides the canvas: a JSON value, or a function of the expression context returning one. */
    deps?: Animatable<Json>;
    paint: PaintFn;
  };

const paints = new Map<string, PaintFn>();

/** Create a draw node. See the module comment. */
export function draw(input: DrawInput): NodeSpec {
  const { paint, bounds, deps, ...rest } = input;
  const key = `${input.id}:${blake3Hex(paint.toString()).slice(0, 16)}`;
  paints.set(key, paint);
  const box = {
    x: bounds.x ?? -bounds.width / 2,
    y: bounds.y ?? -bounds.height / 2,
    width: bounds.width,
    height: bounds.height,
  };
  return node('draw', { ...rest, bounds: box, deps: deps ?? null, paint: key } as NodeInput & Record<string, unknown>);
}

type Matrix = [number, number, number, number, number, number];
type DrawData = {
  id: string;
  paint: string;
  bounds: DrawContext['bounds'];
  deps: Json;
  /** The node's world matrix. */
  matrix: Matrix;
};

const BUDGET_BYTES = 48 * 1024 * 1024;
/** Per image store (one per backend): the ids of cached draw images in least-recently-used order, with their sizes. */
const caches = new WeakMap<object, { order: Map<string, number>; bytes: number }>();

/**
 * The draw image for `key`, rendered on a miss. Images live in the backend's image store, bounded to
 * BUDGET_BYTES (the image just made always stays). Hits and misses give the same pixels: every frame draws
 * through the image.
 */
function imageFor(env: DrawEnv, key: string, render: () => Image): Image {
  let cache = caches.get(env.images);
  if (cache === undefined) {
    cache = { order: new Map(), bytes: 0 };
    caches.set(env.images, cache);
  }
  const id = `vector:draw:${key}`;
  const known = cache.order.get(id);
  if (known !== undefined) {
    cache.order.delete(id);
    if (env.images.has(id)) {
      cache.order.set(id, known);
      return env.images.get(id, id).image;
    }
    cache.bytes -= known;
  }
  const loaded = env.images.adopt(id, id, render());
  const bytes = loaded.width * loaded.height * 4;
  cache.order.set(id, bytes);
  cache.bytes += bytes;
  for (const [oldest, size] of cache.order) {
    if (cache.bytes <= BUDGET_BYTES || oldest === id) break;
    cache.order.delete(oldest);
    cache.bytes -= size;
    env.images.forget(oldest);
  }
  return loaded.image;
}

/** base · matrix: the node's local space to this environment's device pixels. */
function deviceMatrix(env: DrawEnv, m: Readonly<Matrix>): Matrix {
  const [a, b, c, d, e, f] = env.base;
  return [
    a * m[0] + c * m[1],
    b * m[0] + d * m[1],
    a * m[2] + c * m[3],
    b * m[2] + d * m[3],
    a * m[4] + c * m[5] + e,
    b * m[4] + d * m[5] + f,
  ];
}

export const drawDrawer: ScopeDrawer = {
  kind: 'draw',
  extent(env, fx) {
    const data = fx.data as unknown as DrawData;
    const [a, b, c, d, e, f] = deviceMatrix(env, data.matrix);
    const { x, y, width, height } = data.bounds;
    const xs = [
      a * x + c * y + e,
      a * (x + width) + c * y + e,
      a * x + c * (y + height) + e,
      a * (x + width) + c * (y + height) + e,
    ];
    const ys = [
      b * x + d * y + f,
      b * (x + width) + d * y + f,
      b * x + d * (y + height) + f,
      b * (x + width) + d * (y + height) + f,
    ];
    return { l: Math.min(...xs) - 1, t: Math.min(...ys) - 1, r: Math.max(...xs) + 1, b: Math.max(...ys) + 1 };
  },
  draw(env, fx, { box }) {
    const data = fx.data as unknown as DrawData;
    const paint = paints.get(data.paint);
    if (paint === undefined) {
      throw vectorError('OMNI_VECTOR_DRAW_UNBOUND', `Draw node "${data.id}" has no paint function in this process.`, {
        path: `nodes.${data.id}`,
      });
    }
    const device = deviceMatrix(env, data.matrix);
    // The image depends on the linear part and on where the node sits relative to the box, not on where the box is.
    const key = blake3Hex(
      JSON.stringify([
        data.paint,
        data.bounds,
        data.deps,
        device.slice(0, 4),
        device[4] - box.l,
        device[5] - box.t,
        box.r - box.l,
        box.b - box.t,
      ]),
    ).slice(0, 32);
    const image = imageFor(env, key, () =>
      renderToImage(env, box, (inner) => {
        const { ck, canvas } = inner;
        const m = deviceMatrix(inner, data.matrix);
        canvas.save();
        canvas.concat([m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1]);
        const { x, y, width, height } = data.bounds;
        canvas.clipRect(ck.XYWHRect(x, y, width, height), ck.ClipOp.Intersect, true);
        const context: DrawContext = {
          ck,
          bounds: data.bounds,
          deps: data.deps,
          scale: [Math.hypot(device[0], device[1]), Math.hypot(device[2], device[3])],
          shader: (sksl, uniforms = {}, children = []) => {
            const program = runtimeEffect(ck, sksl);
            return program.makeShaderWithChildren(packUniforms(program, uniforms), [...children]);
          },
        };
        try {
          withPurityGuard(() => paint(canvas, context));
        } catch (cause) {
          if ((cause as { code?: string }).code === 'OMNI_CORE_IMPURE') throw cause;
          throw vectorError(
            'OMNI_VECTOR_DRAW_FAILED',
            `The paint function of draw node "${data.id}" threw: ${(cause as Error)?.message ?? String(cause)}`,
            { path: `nodes.${data.id}`, cause },
          );
        } finally {
          canvas.restore();
        }
      }),
    );
    env.canvas.drawImage(image, box.l, box.t, null);
  },
};

export const drawNode: NodeTypeDef = {
  type: 'draw',
  doc: 'Raw CanvasKit drawing from a paint function (see draw()), cached by its deps. Has no children.',
  props: {
    bounds: {
      type: { kind: 'json' },
      default: { x: -50, y: -50, width: 100, height: 100 },
      doc: 'The local rectangle the node covers: { x, y, width, height }.',
    },
    deps: {
      type: { kind: 'json' },
      default: null,
      doc: 'Everything the paint function depends on, as JSON. The drawn image is cached by it.',
    },
    paint: { type: STRING, default: '', doc: 'Key of the paint function registered by draw().' },
  },
  scope: (ctx) => {
    const data: DrawData = {
      id: ctx.id,
      paint: ctx.props.paint as string,
      bounds: ctx.props.bounds as DrawContext['bounds'],
      deps: ctx.props.deps as Json,
      matrix: [...ctx.matrix] as Matrix,
    };
    return { kind: 'draw', data: data as unknown as Json, mode: 'split' };
  },
};
