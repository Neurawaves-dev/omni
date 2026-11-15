/**
 * Resolved paints (solid colors and gradients) to CanvasKit paints and shaders.
 * Gradients interpolate in premultiplied sRGB, as CSS gradients do. Conic
 * angles are degrees, 0 pointing up and increasing clockwise, as in CSS
 * `conic-gradient(from <angle>)`.
 */
import type { GradientStop, Paint, Spread } from '@omni/core';
import type { CanvasKit, Paint as CkPaint, Shader, TileMode } from 'canvaskit-wasm';

/** Skia flag: premultiply the stop colors before interpolating (CSS behavior). */
const INTERPOLATE_IN_PREMUL = 1;

function tileMode(ck: CanvasKit, spread: Spread): TileMode {
  switch (spread) {
    case 'repeat':
      return ck.TileMode.Repeat;
    case 'mirror':
      return ck.TileMode.Mirror;
    default:
      return ck.TileMode.Clamp;
  }
}

function stopColors(stops: readonly GradientStop[]): Float32Array {
  const colors = new Float32Array(stops.length * 4);
  for (const [i, stop] of stops.entries()) colors.set(stop.color, i * 4);
  return colors;
}

/** A shader for a gradient paint, or null for a solid color. The caller deletes it. */
export function makeShader(ck: CanvasKit, paint: Paint): Shader | null {
  switch (paint.type) {
    case 'solid':
      return null;
    case 'linear':
      return ck.Shader.MakeLinearGradient(
        paint.from,
        paint.to,
        stopColors(paint.stops),
        paint.stops.map((s) => s.offset),
        tileMode(ck, paint.spread),
        undefined,
        INTERPOLATE_IN_PREMUL,
      );
    case 'radial':
      return ck.Shader.MakeRadialGradient(
        paint.center,
        paint.radius,
        stopColors(paint.stops),
        paint.stops.map((s) => s.offset),
        tileMode(ck, paint.spread),
        undefined,
        INTERPOLATE_IN_PREMUL,
      );
    case 'conic': {
      // Skia sweeps start at 3 o'clock; CSS conic gradients start at 12 o'clock.
      const [cx, cy] = paint.center;
      const rad = ((paint.angle - 90) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const rotate = [cos, -sin, cx - cos * cx + sin * cy, sin, cos, cy - sin * cx - cos * cy, 0, 0, 1];
      return ck.Shader.MakeSweepGradient(
        cx,
        cy,
        stopColors(paint.stops),
        paint.stops.map((s) => s.offset),
        ck.TileMode.Clamp,
        rotate,
        INTERPOLATE_IN_PREMUL,
        0,
        360,
      );
    }
  }
}

/**
 * Set a CanvasKit paint's color or shader for `paint`, with `alpha` (opacity)
 * applied on top. Returns the shader it created, which the caller deletes
 * after drawing, or null.
 */
export function applyPaint(ck: CanvasKit, target: CkPaint, paint: Paint, alpha: number): Shader | null {
  if (paint.type === 'solid') {
    const [r, g, b, a] = paint.color;
    target.setShader(null);
    target.setColor(ck.Color4f(r, g, b, a * alpha));
    return null;
  }
  const shader = makeShader(ck, paint);
  target.setColor(ck.Color4f(0, 0, 0, 1));
  target.setAlphaf(alpha);
  target.setShader(shader);
  return shader;
}

/** True when drawing with this paint goes through Skia's slow per-pixel shader pipeline. */
export function isShaded(paint: Paint | null): boolean {
  return paint !== null && paint.type !== 'solid';
}
