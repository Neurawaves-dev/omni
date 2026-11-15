/**
 * The draw-list executor: paints a FrameState's ops in order. `begin` saves,
 * clips and opens a layer (opacity, blend mode) sized to its content; `end`
 * restores. Leaves go to their drawers. Selected op ranges are drawn from
 * cached layer images instead (see cache/layer-plan.ts). The canvas matrix is
 * the identity between ops; every op applies `base · matrix` itself.
 */
import type { BeginOp, Clip, DrawOp, LeafOp } from '@omni/core';
import type { Image } from 'canvaskit-wasm';
import type { LayerCache } from '../cache/layer-cache.ts';
import { renderError } from '../errors.ts';
import { ckBlend, mul } from './convert.ts';
import { LEAF_DRAWERS, leafBox } from './drawers.ts';
import type { DrawEnv } from './env.ts';
import { type Box, EMPTY_BOX, intersectBox, isEmptyBox, pixelBox, rectBox, unionBox } from './geometry.ts';
import { isOpaque } from './resources.ts';

/** An op range drawn from one layer image: ops [start, end) rendered into `box` (whole device pixels). */
export type LayerUse = {
  /** The node whose descendants the range holds. */
  node: string;
  start: number;
  end: number;
  /** Content hash of the ops (and the device transform), the cache key. */
  key: string;
  box: Box;
  /** False when the subtree has TS expressions: never store such an entry across runs. */
  persistable: boolean;
};

export type DrawStats = {
  /** Leaves skipped because they lie wholly outside the canvas. */
  culled: number;
  layerHits: number;
  layerMisses: number;
};

export function emptyDrawStats(): DrawStats {
  return { culled: 0, layerHits: 0, layerMisses: 0 };
}

export type ExecuteOptions = {
  from?: number;
  to?: number;
  /** Ranges to draw from layer images, sorted by start, not overlapping, balanced. */
  layers?: readonly LayerUse[];
  cache?: LayerCache<Image> | null;
  stats?: DrawStats;
};

type ScopeHandler<O> = (env: DrawEnv, op: O, state: ExecState) => void;

type ExecState = {
  ops: readonly DrawOp[];
  index: number;
  ends: Int32Array;
  saves: number[];
  boxes: Map<number, Box | null>;
};

/**
 * Matching end index for each begin in [from, to), checking that the ops are
 * balanced and that each end closes the begin with the same id.
 */
export function matchEnds(ops: readonly DrawOp[], from = 0, to = ops.length): Int32Array {
  const ends = new Int32Array(ops.length).fill(-1);
  const open: number[] = [];
  for (let i = from; i < to; i++) {
    const op = ops[i] as DrawOp;
    if (op.op === 'begin') open.push(i);
    else if (op.op === 'end') {
      const start = open.pop();
      if (start === undefined || (ops[start] as BeginOp).id !== op.id) {
        throw renderError(
          'OMNI_RENDER_BAD_FRAME',
          `End op for "${op.id}" at index ${i} does not close an open begin.`,
          {
            details: { index: i },
          },
        );
      }
      ends[start] = i;
    }
  }
  if (open.length > 0) {
    const index = open[open.length - 1] as number;
    throw renderError('OMNI_RENDER_BAD_FRAME', `Begin op for "${(ops[index] as BeginOp).id}" has no end.`, {
      details: { index },
    });
  }
  return ends;
}

function leafDeviceBox(env: DrawEnv, op: LeafOp): Box | null {
  return leafBox(env, op);
}

/** The device box of a clip shape. */
export function clipBox(env: DrawEnv, clip: Clip, id: string): Box {
  const m = mul(env.base, clip.matrix);
  if (clip.shape === 'path') {
    const b = env.paths.get(clip.d, id).getBounds();
    const rect = {
      x: b[0] as number,
      y: b[1] as number,
      width: (b[2] as number) - (b[0] as number),
      height: (b[3] as number) - (b[1] as number),
    };
    return rectBox(m, rect, 0);
  }
  return rectBox(m, clip, 0);
}

/**
 * The device box of ops [from, to), limited by `clip`, or null when some op's
 * extent is unknown. Nested scopes are limited by their own clips.
 */
export function rangeBox(
  env: DrawEnv,
  ops: readonly DrawOp[],
  from: number,
  to: number,
  ends: Int32Array,
  memo?: Map<number, Box | null>,
): Box | null {
  let box: Box = { ...EMPTY_BOX };
  for (let i = from; i < to; i++) {
    const op = ops[i] as DrawOp;
    if (op.op === 'end') continue;
    if (op.op === 'begin') {
      const end = ends[i] as number;
      const inner = scopeBox(env, ops, i, end, ends, memo);
      if (inner === null) return null;
      box = unionBox(box, inner);
      i = end;
      continue;
    }
    const leaf = leafDeviceBox(env, op);
    if (leaf === null) return null;
    box = unionBox(box, leaf);
  }
  return box;
}

/**
 * The input ranges of an fx scope: the whole content, or for a split scope one range per direct child
 * (a child scope, or a lone leaf op).
 */
export function scopeInputs(
  ops: readonly DrawOp[],
  begin: number,
  end: number,
  ends: Int32Array,
): { start: number; end: number }[] {
  const fx = (ops[begin] as BeginOp).fx;
  if (fx === undefined || !fx.split) return [{ start: begin + 1, end }];
  const units: { start: number; end: number }[] = [];
  for (let i = begin + 1; i < end; ) {
    const close = (ops[i] as DrawOp).op === 'begin' ? (ends[i] as number) + 1 : i + 1;
    units.push({ start: i, end: close });
    i = close;
  }
  return units;
}

export function scopeBox(
  env: DrawEnv,
  ops: readonly DrawOp[],
  begin: number,
  end: number,
  ends: Int32Array,
  memo?: Map<number, Box | null>,
): Box | null {
  if (memo?.has(begin)) return memo.get(begin) ?? null;
  const op = ops[begin] as BeginOp;
  let box = rangeBox(env, ops, begin + 1, end, ends, memo);
  if (op.fx !== undefined) {
    const drawer = env.custom.scope(op.fx.kind);
    if (drawer?.extent !== undefined) box = drawer.extent(env, op.fx, box);
  }
  if (op.clip !== null) {
    const clip = clipBox(env, op.clip, op.id);
    box = box === null ? clip : intersectBox(box, clip);
  }
  memo?.set(begin, box);
  return box;
}

function applyClip(env: DrawEnv, clip: Clip, id: string): void {
  const { ck } = env;
  const m = mul(env.base, clip.matrix);
  let builder: InstanceType<typeof ck.PathBuilder>;
  if (clip.shape === 'path') {
    builder = new ck.PathBuilder(env.paths.get(clip.d, id));
    builder.setFillType(clip.fillRule === 'evenodd' ? ck.FillType.EvenOdd : ck.FillType.Winding);
  } else {
    builder = new ck.PathBuilder();
    const r = Float32Array.of(clip.x, clip.y, clip.x + clip.width, clip.y + clip.height);
    if (clip.shape === 'ellipse') builder.addOval(r, false, 0);
    else if (clip.radii.some((v) => v > 0)) {
      const [a, b, c, d] = clip.radii;
      builder.addRRect(
        Float32Array.of(r[0] as number, r[1] as number, r[2] as number, r[3] as number, a, a, b, b, c, c, d, d),
        false,
      );
    } else builder.addRect(r, false);
  }
  builder.transform([m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1]);
  const path = builder.detachAndDelete();
  env.canvas.clipPath(path, ck.ClipOp.Intersect, true);
  path.delete();
}

const begin: ScopeHandler<BeginOp> = (env, op, state) => {
  state.saves.push(env.canvas.save());
  if (op.clip !== null) applyClip(env, op.clip, op.id);
  if (op.opacity < 1 || op.blend !== 'normal') {
    const end = state.ends[state.index] as number;
    const box = scopeBox(env, state.ops, state.index, end, state.ends, state.boxes);
    const layer = env.paints.layer;
    layer.setColor(env.ck.Color4f(0, 0, 0, op.opacity));
    layer.setBlendMode(ckBlend(env.ck, op.blend));
    env.canvas.saveLayer(layer, box === null ? null : layerBounds(box, env));
  }
};

/** saveLayer bounds: the content box clamped to the canvas (an empty box allocates nothing). */
function layerBounds(box: Box, env: DrawEnv): Float32Array {
  const b = intersectBox(box, { l: 0, t: 0, r: env.width, b: env.height });
  return isEmptyBox(b) ? Float32Array.of(0, 0, 0, 0) : Float32Array.of(b.l, b.t, b.r, b.b);
}

const end: ScopeHandler<Extract<DrawOp, { op: 'end' }>> = (env, _op, state) => {
  const count = state.saves.pop();
  if (count !== undefined) env.canvas.restoreToCount(count);
};

/**
 * Draw an fx scope whole: open it like a plain begin (save, clip, opacity and blend layer), draw each
 * input range into an image over the effect's box, let the registered scope drawer composite them,
 * and close the scope. Returns the index of the scope's end op.
 */
function drawFx(env: DrawEnv, op: BeginOp, state: ExecState): number {
  const fx = op.fx as NonNullable<BeginOp['fx']>;
  const index = state.index;
  const close = state.ends[index] as number;
  const drawer = env.custom.scope(fx.kind);
  if (drawer === undefined) {
    throw renderError('OMNI_RENDER_NO_DRAWER', `No scope drawer for fx kind "${fx.kind}" (node "${op.id}").`, {
      details: { kind: fx.kind, index },
    });
  }
  begin(env, op, state);
  const full = intersectBox(
    scopeBox(env, state.ops, index, close, state.ends, state.boxes) ?? { l: 0, t: 0, r: env.width, b: env.height },
    { l: 0, t: 0, r: env.width, b: env.height },
  );
  const box = pixelBox(full, env.width, env.height);
  if (!isEmptyBox(box)) {
    const images: Image[] = [];
    try {
      for (const range of scopeInputs(state.ops, index, close, state.ends)) {
        images.push(
          renderLayerImage(env, state.ops, {
            node: op.id,
            start: range.start,
            end: range.end,
            key: '',
            box,
            persistable: false,
          }),
        );
      }
      drawer.draw(env, fx, { images, box });
    } finally {
      for (const image of images) image.delete();
    }
  }
  end(env, state.ops[close] as Extract<DrawOp, { op: 'end' }>, state);
  return close;
}

/**
 * The handler for every op type FrameState defines. A new op type in
 * @omni/core fails to type-check here until it gets a drawer, and a test
 * fails at runtime too.
 */
export const OP_HANDLERS: {
  [K in DrawOp['op']]: K extends 'begin' | 'end'
    ? ScopeHandler<Extract<DrawOp, { op: K }>>
    : (env: DrawEnv, op: Extract<DrawOp, { op: K }>) => void;
} = { begin, end, ...LEAF_DRAWERS };

/** Op types this executor can draw. */
export const DRAWN_OP_TYPES: readonly string[] = Object.freeze(Object.keys(OP_HANDLERS).sort());

function drawLayer(env: DrawEnv, ops: readonly DrawOp[], use: LayerUse, options: ExecuteOptions): void {
  const cache = options.cache ?? null;
  let image = cache?.get(use.key);
  let owned = false;
  if (image === undefined) {
    image = renderLayerImage(env, ops, use);
    if (options.stats !== undefined) options.stats.layerMisses++;
    const bytes = (use.box.r - use.box.l) * (use.box.b - use.box.t) * 4;
    owned = !(cache?.set(use.key, image, bytes, use.persistable) ?? false);
  } else if (options.stats !== undefined) {
    options.stats.layerHits++;
  }
  env.canvas.drawImage(image, use.box.l, use.box.t, null);
  if (owned) image.delete();
}

/**
 * Render ops [use.start, use.end) into a transparent image covering use.box.
 * A layer whose pixels are all opaque (a background, say) is typed opaque, so
 * it draws as a plain copy: the same pixels, about 6 times faster at 1080p.
 */
export function renderLayerImage(env: DrawEnv, ops: readonly DrawOp[], use: LayerUse): Image {
  const width = use.box.r - use.box.l;
  const height = use.box.b - use.box.t;
  const surface = env.makeSurface(width, height);
  if (surface === null) {
    throw renderError('OMNI_RENDER_SURFACE', `Could not create a ${width}x${height} layer surface.`);
  }
  let snapshot: Image;
  try {
    const canvas = surface.getCanvas();
    canvas.clear(env.ck.Color4f(0, 0, 0, 0));
    const base = mul([1, 0, 0, 1, -use.box.l, -use.box.t], env.base);
    execute({ ...env, canvas, base, width, height }, ops, { from: use.start, to: use.end });
    snapshot = surface.makeImageSnapshot();
  } finally {
    surface.delete();
  }
  const { ck } = env;
  const info = {
    width,
    height,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Premul,
    colorSpace: ck.ColorSpace.SRGB,
  };
  const pixels = snapshot.readPixels(0, 0, info) as Uint8Array | null;
  if (pixels === null || !isOpaque(pixels)) return snapshot;
  const opaque = ck.MakeImage({ ...info, alphaType: ck.AlphaType.Opaque }, pixels, width * 4);
  if (opaque === null) return snapshot;
  snapshot.delete();
  return opaque;
}

/** Paint ops [from, to) on env.canvas. */
export function execute(env: DrawEnv, ops: readonly DrawOp[], options: ExecuteOptions = {}): void {
  const from = options.from ?? 0;
  const to = options.to ?? ops.length;
  const state: ExecState = { ops, index: from, ends: matchEnds(ops, from, to), saves: [], boxes: new Map() };
  const canvas: Box = { l: 0, t: 0, r: env.width, b: env.height };
  const layers = options.layers ?? [];
  let next = 0;
  for (let i = from; i < to; i++) {
    const use = layers[next];
    if (use !== undefined && use.start === i) {
      drawLayer(env, ops, use, options);
      i = use.end - 1;
      next++;
      continue;
    }
    const op = ops[i] as DrawOp;
    state.index = i;
    switch (op.op) {
      case 'begin':
        if (op.fx === undefined) {
          begin(env, op, state);
        } else {
          i = drawFx(env, op, state);
          while (layers[next] !== undefined && (layers[next] as LayerUse).start <= i) next++;
        }
        break;
      case 'end':
        end(env, op, state);
        break;
      default: {
        const draw = OP_HANDLERS[op.op] as ((env: DrawEnv, op: LeafOp) => void) | undefined;
        if (draw === undefined) {
          throw renderError('OMNI_RENDER_NO_DRAWER', `No drawer for op type "${(op as { op: string }).op}".`, {
            details: { op: (op as { op: string }).op, index: i },
          });
        }
        const box = leafDeviceBox(env, op);
        if (box !== null && isEmptyBox(intersectBox(box, canvas))) {
          if (options.stats !== undefined) options.stats.culled++;
          break;
        }
        draw(env, op);
      }
    }
  }
}
