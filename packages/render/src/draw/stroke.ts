/**
 * Strokes: width, caps, joins, miter limit, dashes and trims.
 * Trim cuts the path first (fractions of its total length, across all
 * contours, wrapping around when shifted by the offset); dashes then run
 * along what is left, starting at its beginning.
 */
import type { Stroke } from '@omni/core';
import type { CanvasKit, Paint as CkPaint, Path, PathEffect } from 'canvaskit-wasm';

/** Set the stroke geometry of a CanvasKit paint. Returns the dash effect it created, if any (the caller deletes it). */
export function applyStroke(ck: CanvasKit, paint: CkPaint, stroke: Stroke): PathEffect | null {
  paint.setStyle(ck.PaintStyle.Stroke);
  paint.setStrokeWidth(stroke.width);
  paint.setStrokeCap(
    stroke.cap === 'round' ? ck.StrokeCap.Round : stroke.cap === 'square' ? ck.StrokeCap.Square : ck.StrokeCap.Butt,
  );
  paint.setStrokeJoin(
    stroke.join === 'round' ? ck.StrokeJoin.Round : stroke.join === 'bevel' ? ck.StrokeJoin.Bevel : ck.StrokeJoin.Miter,
  );
  paint.setStrokeMiter(stroke.miterLimit);
  if (stroke.dash === null) {
    paint.setPathEffect(null);
    return null;
  }
  const effect = ck.PathEffect.MakeDash(stroke.dash, stroke.dashOffset);
  paint.setPathEffect(effect);
  return effect;
}

/** Trim parameters reduced to one visible span, or none or all of the path. */
export type TrimSpan =
  | { kind: 'none' }
  | { kind: 'all' }
  | { kind: 'span'; start: number; end: number; wraps: boolean };

/**
 * The visible part of a path for trimStart, trimEnd and trimOffset (all as
 * fractions of the length). Start and end may come in either order.
 */
export function trimSpan(trim: { start: number; end: number; offset: number }): TrimSpan {
  const lo = Math.min(trim.start, trim.end);
  const hi = Math.max(trim.start, trim.end);
  const length = hi - lo;
  if (!(length > 0)) return { kind: 'none' };
  if (length >= 1) return { kind: 'all' };
  const shifted = lo + trim.offset;
  const start = shifted - Math.floor(shifted);
  const end = start + length;
  return end <= 1 ? { kind: 'span', start, end, wraps: false } : { kind: 'span', start, end: end - 1, wraps: true };
}

/**
 * The trimmed copy of a path, or null when nothing is left. The caller deletes
 * the result unless it is `path` itself (returned when nothing is cut).
 */
export function trimPath(path: Path, trim: Stroke['trim']): Path | null {
  if (trim === null) return path;
  const span = trimSpan(trim);
  if (span.kind === 'none') return null;
  if (span.kind === 'all') return path;
  // Skia works in float32 and refuses spans that cut nothing, logging "Invalid args to trim()": start <= 0 and
  // end >= 1, or an empty gap. A write animation ends a hair short of 1 in float64 (0.9999999999999999) and that is
  // 1 in float32, so the checks run on the float32 values: such spans keep the whole path, and one thinner than
  // float32 can tell apart shows nothing.
  const start = Math.fround(span.start);
  const end = Math.fround(span.end);
  if (span.wraps ? end >= start : start <= 0 && end >= 1) return path;
  if (!span.wraps && start >= end) return null;
  const out = span.wraps ? path.makeTrimmed(span.end, span.start, true) : path.makeTrimmed(span.start, span.end, false);
  if (out === null) return path;
  if (out.isEmpty()) {
    out.delete();
    return null;
  }
  return out;
}
