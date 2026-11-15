/** Building path ops for plots: strokes with draw-on trims, fills and TeX labels at a point. */
import { type EmitContext, type LeafOp, multiply, type Paint, type Stroke } from '@omni/core';
import { layoutTex } from '../tex/layout.ts';
import { piecesToOps } from '../tex/node.ts';
import { staticPieces } from '../tex/pieces.ts';
import type { Vec } from './frame.ts';

type Ctx = Pick<EmitContext, 'id' | 'matrix' | 'opacity' | 'blend'>;

export function strokeOp(
  ctx: Ctx,
  d: string,
  paint: Paint | null,
  width: number,
  options: { draw?: number; opacity?: number; dash?: number[] | null; cap?: Stroke['cap'] } = {},
): LeafOp | null {
  const draw = options.draw ?? 1;
  if (paint === null || width <= 0 || d === '' || draw <= 0) return null;
  return {
    op: 'path',
    id: ctx.id,
    matrix: ctx.matrix,
    opacity: ctx.opacity * (options.opacity ?? 1),
    blend: ctx.blend,
    d,
    fillRule: 'nonzero',
    fill: null,
    stroke: {
      paint,
      width,
      cap: options.cap ?? 'round',
      join: 'round',
      miterLimit: 4,
      dash: options.dash ?? null,
      dashOffset: 0,
      trim: draw < 1 ? { start: 0, end: draw, offset: 0 } : null,
    },
  };
}

export function fillOp(ctx: Ctx, d: string, paint: Paint | null, opacity = 1): LeafOp | null {
  if (paint === null || d === '' || opacity <= 0) return null;
  return {
    op: 'path',
    id: ctx.id,
    matrix: ctx.matrix,
    opacity: ctx.opacity * opacity,
    blend: ctx.blend,
    d,
    fillRule: 'nonzero',
    fill: paint,
    stroke: null,
  };
}

export function dotOp(ctx: Ctx, at: Vec, r: number, paint: Paint | null, opacity = 1): LeafOp | null {
  if (paint === null || r <= 0 || opacity <= 0) return null;
  return {
    op: 'ellipse',
    id: ctx.id,
    matrix: multiply(ctx.matrix, [1, 0, 0, 1, at[0], at[1]]),
    opacity: ctx.opacity * opacity,
    blend: ctx.blend,
    rect: { x: -r, y: -r, width: 2 * r, height: 2 * r },
    fill: paint,
    stroke: null,
  };
}

/** The size of a TeX label in pixels. */
export function labelSize(tex: string, size: number): { width: number; height: number } {
  const box = layoutTex(tex, false).box;
  return { width: (box.width * size) / 1000, height: (box.height * size) / 1000 };
}

/** Ops of a TeX label whose anchor point (anchorX, anchorY of its box) sits at `at`. */
export function labelOps(
  ctx: Ctx,
  tex: string,
  at: Vec,
  size: number,
  paint: Paint | null,
  anchor: Vec = [0.5, 0.5],
  opacity = 1,
): LeafOp[] {
  if (tex === '' || paint === null || opacity <= 0) return [];
  const pieces = staticPieces(layoutTex(tex, false), { size, anchorX: anchor[0], anchorY: anchor[1] }, {});
  return piecesToOps(
    { ...ctx, matrix: multiply(ctx.matrix, [1, 0, 0, 1, at[0], at[1]]), opacity: ctx.opacity * opacity },
    pieces,
    paint,
    null,
    'nonzero',
    `nodes.${ctx.id}`,
  );
}

/** A filled arrowhead with its tip at `tip`, pointing along `dir` (unit). */
export function arrowHead(tip: Vec, dir: Vec, length: number, width: number): string {
  const back: Vec = [tip[0] - dir[0] * length, tip[1] - dir[1] * length];
  const n: Vec = [-dir[1] * (width / 2), dir[0] * (width / 2)];
  const f = (v: number) => String(Math.round(v * 1000) / 1000);
  return `M${f(tip[0])} ${f(tip[1])}L${f(back[0] + n[0])} ${f(back[1] + n[1])}L${f(back[0] - n[0])} ${f(back[1] - n[1])}Z`;
}
