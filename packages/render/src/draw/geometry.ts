/**
 * Device-space bounding boxes, used to size layers (saveLayer bounds and
 * cached layer images) and to estimate draw cost. Boxes are conservative:
 * they contain every pixel an op can touch, including stroke joins and caps
 * and one pixel of antialiasing.
 */
import type { Mat2D, Rect, Stroke } from '@omni/core';

/** An axis-aligned box in device pixels: left, top, right, bottom. */
export type Box = { l: number; t: number; r: number; b: number };

export const EMPTY_BOX: Readonly<Box> = Object.freeze({
  l: Number.POSITIVE_INFINITY,
  t: Number.POSITIVE_INFINITY,
  r: Number.NEGATIVE_INFINITY,
  b: Number.NEGATIVE_INFINITY,
});

/** Antialiasing can touch one pixel beyond the geometry. */
const AA_MARGIN = 1;

export function isEmptyBox(box: Readonly<Box>): boolean {
  return !(box.r > box.l && box.b > box.t);
}

export function unionBox(a: Readonly<Box>, b: Readonly<Box>): Box {
  return { l: Math.min(a.l, b.l), t: Math.min(a.t, b.t), r: Math.max(a.r, b.r), b: Math.max(a.b, b.b) };
}

export function intersectBox(a: Readonly<Box>, b: Readonly<Box>): Box {
  return { l: Math.max(a.l, b.l), t: Math.max(a.t, b.t), r: Math.min(a.r, b.r), b: Math.min(a.b, b.b) };
}

/** The smallest box of whole pixels that contains `box`, clamped to the canvas. Empty boxes stay empty. */
export function pixelBox(box: Readonly<Box>, width: number, height: number): Box {
  const out = {
    l: Math.max(0, Math.floor(box.l)),
    t: Math.max(0, Math.floor(box.t)),
    r: Math.min(width, Math.ceil(box.r)),
    b: Math.min(height, Math.ceil(box.b)),
  };
  return isEmptyBox(out) ? { l: 0, t: 0, r: 0, b: 0 } : out;
}

export function boxArea(box: Readonly<Box>): number {
  return isEmptyBox(box) ? 0 : (box.r - box.l) * (box.b - box.t);
}

/** How far a stroke can reach beyond its path, in local units. */
export function strokeOutset(stroke: Stroke | null): number {
  if (stroke === null) return 0;
  const join = stroke.join === 'miter' ? Math.max(1, stroke.miterLimit) : 1;
  const cap = stroke.cap === 'square' ? Math.SQRT2 : 1;
  return (stroke.width / 2) * Math.max(join, cap);
}

/** The device box of a local rectangle grown by `outset` local units, under matrix m. */
export function rectBox(m: Readonly<Mat2D>, rect: Readonly<Rect>, outset: number): Box {
  const x0 = rect.x - outset;
  const y0 = rect.y - outset;
  const x1 = rect.x + rect.width + outset;
  const y1 = rect.y + rect.height + outset;
  const [a, b, c, d, e, f] = m;
  const xs = [a * x0 + c * y0 + e, a * x1 + c * y0 + e, a * x0 + c * y1 + e, a * x1 + c * y1 + e];
  const ys = [b * x0 + d * y0 + f, b * x1 + d * y0 + f, b * x0 + d * y1 + f, b * x1 + d * y1 + f];
  if (![...xs, ...ys].every(Number.isFinite)) {
    return {
      l: Number.NEGATIVE_INFINITY,
      t: Number.NEGATIVE_INFINITY,
      r: Number.POSITIVE_INFINITY,
      b: Number.POSITIVE_INFINITY,
    };
  }
  return {
    l: Math.min(...xs) - AA_MARGIN,
    t: Math.min(...ys) - AA_MARGIN,
    r: Math.max(...xs) + AA_MARGIN,
    b: Math.max(...ys) + AA_MARGIN,
  };
}

/** A whole-canvas box, for ops whose extent is unknown. */
export function canvasBox(width: number, height: number): Box {
  return { l: 0, t: 0, r: width, b: height };
}
