/**
 * Which op ranges to draw from cached layer images.
 *
 * Candidates are nodes with children; a candidate's content is the ops of its
 * descendants, which evaluation emits as one contiguous range. At frame f a
 * candidate is drawn from a layer when all of these hold, each a pure function
 * of the IR and f (so chunked, seeked and repeated renders decide alike):
 * - settled: its ops at f + 1 are identical to its ops at f;
 * - isolated: no blend mode in it reaches the backdrop (layers are isolated);
 * - worth it: the estimated cost of drawing the ops beats blitting the image.
 * Nothing inside an fx scope (masks, transitions, effects, adjustment layers,
 * draw nodes) is a candidate: the scope draws its inputs into images itself.
 * Candidates that contain fx scopes are fine.
 * The cache key is a BLAKE3 hash of the ops, the device transform and the
 * canvas size, so equal content shares one image however it was produced.
 */
import { blake3Hex, type Composition, type DrawOp, type LeafOp, type Paint, subtreeHasExpressions } from '@omni/core';
import { isIntegerTranslate, mul } from '../draw/convert.ts';
import { leafBox } from '../draw/drawers.ts';
import type { DrawEnv } from '../draw/env.ts';
import { type LayerUse, matchEnds, rangeBox, scopeBox } from '../draw/executor.ts';
import { type Box, boxArea, intersectBox, isEmptyBox, pixelBox } from '../draw/geometry.ts';
import { isShaded } from '../draw/paint.ts';

/** Bump when the layer drawing semantics change, so old keys never match. */
const LAYER_FORMAT = 1;

export type LayerPlan = {
  /** For each node id, the candidates whose content includes it, outermost first. */
  readonly chains: ReadonlyMap<string, readonly string[]>;
  /** Candidates whose subtree has TS expressions (their entries are never persistable). */
  readonly withExpressions: ReadonlySet<string>;
};

/** Find the cache candidates of a composition (every node with children). */
export function planLayers(ir: Composition): LayerPlan {
  const chains = new Map<string, readonly string[]>();
  const withExpressions = new Set<string>();
  const visit = (id: string, chain: readonly string[]): void => {
    chains.set(id, chain);
    const node = ir.nodes[id];
    if (node === undefined || node.children.length === 0) return;
    if (subtreeHasExpressions(ir, id)) withExpressions.add(id);
    const inner = [...chain, id];
    for (const child of node.children) visit(child, inner);
  };
  visit(ir.root, []);
  return { chains, withExpressions };
}

/** A frame's ops with memoized JSON text per op, for equality checks and keys. */
export class OpsView {
  readonly ops: readonly DrawOp[];
  readonly #text: (string | undefined)[];
  #runs: Map<string, { start: number; end: number }> | undefined;
  #ends: Int32Array | undefined;

  constructor(ops: readonly DrawOp[]) {
    this.ops = ops;
    this.#text = new Array(ops.length);
  }

  text(i: number): string {
    let text = this.#text[i];
    if (text === undefined) {
      text = JSON.stringify(this.ops[i]);
      this.#text[i] = text;
    }
    return text;
  }

  ends(): Int32Array {
    this.#ends ??= matchEnds(this.ops);
    return this.#ends;
  }

  /** The op range of every candidate present in this frame. */
  runs(plan: LayerPlan): Map<string, { start: number; end: number }> {
    if (this.#runs !== undefined) return this.#runs;
    const runs = new Map<string, { start: number; end: number }>();
    const broken = new Set<string>();
    this.ops.forEach((op, i) => {
      for (const c of plan.chains.get(op.id) ?? []) {
        const run = runs.get(c);
        if (run === undefined) runs.set(c, { start: i, end: i + 1 });
        else if (run.end === i) run.end = i + 1;
        else broken.add(c);
      }
    });
    for (const c of broken) runs.delete(c);
    this.#runs = runs;
    return runs;
  }
}

/**
 * Cost weights, in units of blitting one pixel of a translucent layer image
 * (3.2 ns in CanvasKit's WASM raster backend on the dev machine, measured in
 * T2). Shaders (gradients, resampled images) take Skia's per-pixel pipeline,
 * which is slow in WASM; opaque solid fills take fast blitters.
 */
export const LAYER_COSTS = {
  /** JS-to-WASM overhead of one leaf op (4.9 us). */
  op: 1500,
  clip: 600,
  /** Opaque solid fills (0.27 ns per pixel). */
  opaquePx: 0.09,
  /** Translucent solid fills (2.7 ns per pixel). */
  translucentPx: 0.85,
  /** Strokes cover a fraction of their bounds. */
  strokePx: 0.3,
  /** Gradients (26 ns per pixel). */
  shadedPx: 8,
  /** Scaled, rotated or sub-pixel images (55 ns per pixel, bilinear). */
  sampledImagePx: 18,
  /** Whole-pixel, unscaled images are copies. */
  copiedImagePx: 1,
  /** Unknown custom drawers (text, effects): assume moderately expensive. */
  customPx: 4,
  /** A nested layer: allocate, clear and composite. */
  layerPx: 1.2,
  /** An effect scope: its inputs are layers, and a shader or filter runs over the result. */
  fxPx: 12,
  /** One drawImage call (1.4 us). */
  blitOverhead: 450,
  /** The drawn cost must exceed the blit cost by this factor. */
  gain: 1.25,
} as const;

export type SelectOptions = {
  /** Take every settled, isolated candidate whatever the cost (tests use this to exercise layers). */
  ignoreCost?: boolean;
};

function fillCost(paint: Paint | null, opacity: number): number {
  if (paint === null) return 0;
  if (isShaded(paint)) return LAYER_COSTS.shadedPx;
  return paint.type === 'solid' && paint.color[3] * opacity >= 1 ? LAYER_COSTS.opaquePx : LAYER_COSTS.translucentPx;
}

function leafCost(env: DrawEnv, op: LeafOp, canvas: Box): number {
  const box = leafBox(env, op);
  const area = box === null ? env.width * env.height : boxArea(intersectBox(box, canvas));
  switch (op.op) {
    case 'rect':
    case 'ellipse':
    case 'path': {
      const fill = fillCost(op.fill, op.opacity);
      const stroke = op.stroke === null ? 0 : isShaded(op.stroke.paint) ? LAYER_COSTS.shadedPx : LAYER_COSTS.strokePx;
      const effects = op.stroke !== null && (op.stroke.dash !== null || op.stroke.trim !== null) ? 2 : 0;
      return LAYER_COSTS.op * (1 + effects) + area * (fill + stroke);
    }
    case 'image': {
      const m = mul(env.base, op.matrix);
      const copied =
        isIntegerTranslate(m) &&
        Number.isInteger(op.dst.x) &&
        Number.isInteger(op.dst.y) &&
        (op.srcRect === null || (op.srcRect.width === op.dst.width && op.srcRect.height === op.dst.height));
      return LAYER_COSTS.op + area * (copied ? LAYER_COSTS.copiedImagePx : LAYER_COSTS.sampledImagePx);
    }
    case 'custom':
      return LAYER_COSTS.op + area * LAYER_COSTS.customPx;
  }
}

/** Estimated cost of drawing ops [from, to) directly. */
export function directCost(env: DrawEnv, view: OpsView, from: number, to: number): number {
  const canvas: Box = { l: 0, t: 0, r: env.width, b: env.height };
  const ends = view.ends();
  let cost = 0;
  for (let i = from; i < to; i++) {
    const op = view.ops[i] as DrawOp;
    if (op.op === 'end') continue;
    if (op.op === 'begin') {
      if (op.clip !== null) cost += LAYER_COSTS.clip;
      if (op.fx !== undefined) {
        const box = scopeBox(env, view.ops, i, ends[i] as number, ends);
        cost +=
          LAYER_COSTS.op +
          (box === null ? env.width * env.height : boxArea(intersectBox(box, canvas))) * LAYER_COSTS.fxPx;
      }
      if (op.opacity < 1 || op.blend !== 'normal') {
        const box = scopeBox(env, view.ops, i, ends[i] as number, ends);
        cost +=
          LAYER_COSTS.op +
          (box === null ? env.width * env.height : boxArea(intersectBox(box, canvas))) * LAYER_COSTS.layerPx;
      }
      continue;
    }
    cost += leafCost(env, op, canvas);
  }
  return cost;
}

/** True when no blend mode in ops [from, to) reaches past the range (all sit inside a layer opened in it). */
export function isIsolated(ops: readonly DrawOp[], from: number, to: number): boolean {
  let layers = 0;
  const open: boolean[] = [];
  for (let i = from; i < to; i++) {
    const op = ops[i] as DrawOp;
    if (op.op === 'begin') {
      if (op.blend !== 'normal' && layers === 0) return false;
      const isLayer = op.opacity < 1 || op.blend !== 'normal' || op.fx !== undefined;
      open.push(isLayer);
      if (isLayer) layers++;
    } else if (op.op === 'end') {
      if (open.pop() === true) layers--;
    } else if (op.blend !== 'normal' && layers === 0) {
      return false;
    }
  }
  return true;
}

function sameOps(
  a: OpsView,
  ar: { start: number; end: number },
  b: OpsView,
  br: { start: number; end: number },
): boolean {
  if (ar.end - ar.start !== br.end - br.start) return false;
  for (let k = 0; k < ar.end - ar.start; k++) {
    if (a.text(ar.start + k) !== b.text(br.start + k)) return false;
  }
  return true;
}

/** The content key of ops [from, to) under env's device transform and canvas size. */
export function layerKey(env: DrawEnv, view: OpsView, from: number, to: number): string {
  const parts = [JSON.stringify([LAYER_FORMAT, env.base, env.width, env.height])];
  for (let i = from; i < to; i++) parts.push(view.text(i));
  return blake3Hex(parts.join('\n'));
}

/**
 * The op ranges of frame `cur` to draw from layer images, given the next
 * frame `next`. Outer candidates win over the ones nested in them. `carried`
 * holds keys already known for this frame's content: a candidate chosen at
 * frame f - 1 was settled, so its content and key are the same at f.
 */
export function selectLayers(
  env: DrawEnv,
  plan: LayerPlan,
  cur: OpsView,
  next: OpsView,
  options: SelectOptions = {},
  carried?: ReadonlyMap<string, string>,
): LayerUse[] {
  const runs = cur.runs(plan);
  const nextRuns = next.runs(plan);
  const uses: LayerUse[] = [];
  const canvas: Box = { l: 0, t: 0, r: env.width, b: env.height };
  const ends = cur.ends();
  let i = 0;
  const n = cur.ops.length;
  while (i < n) {
    const chain = plan.chains.get((cur.ops[i] as DrawOp).id) ?? [];
    let chosen: LayerUse | undefined;
    for (const candidate of chain) {
      const run = runs.get(candidate);
      if (run === undefined || run.start !== i) continue;
      const nextRun = nextRuns.get(candidate);
      if (nextRun === undefined || !sameOps(cur, run, next, nextRun)) continue;
      if (!isIsolated(cur.ops, run.start, run.end)) continue;
      const raw = rangeBox(env, cur.ops, run.start, run.end, ends);
      const box = pixelBox(raw === null ? canvas : intersectBox(raw, canvas), env.width, env.height);
      if (isEmptyBox(box)) continue;
      if (!options.ignoreCost) {
        const blit = boxArea(box) + LAYER_COSTS.blitOverhead;
        if (directCost(env, cur, run.start, run.end) <= blit * LAYER_COSTS.gain) continue;
      }
      const key = carried?.get(candidate) ?? layerKey(env, cur, run.start, run.end);
      chosen = {
        node: candidate,
        start: run.start,
        end: run.end,
        key,
        box,
        persistable: !plan.withExpressions.has(candidate),
      };
      break;
    }
    if (chosen !== undefined) {
      uses.push(chosen);
      i = chosen.end;
    } else {
      // An fx scope draws its inputs itself, without layer images: nothing inside it is a candidate.
      const op = cur.ops[i] as DrawOp;
      i = op.op === 'begin' && op.fx !== undefined ? (ends[i] as number) + 1 : i + 1;
    }
  }
  return uses;
}
