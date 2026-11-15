/**
 * Text on a path: the shaped line's glyphs placed along an SVG path with
 * ContourMeasure. Each glyph's advance midpoint sits on the path at its
 * distance from the line start, turned to the tangent; marks keep their
 * offset from the baseline. Glyphs past either end of the path are hidden,
 * as in SVG textPath. Kinetic units move glyphs in the tangent frame:
 * x along the path, y across it.
 * Browser-safe: no Node modules.
 */
import type { Rect } from '@omni/core';
import type { PathMeasure } from './engine.ts';
import type { Pose } from './kinetic.ts';
import type { ShapedParagraph } from './paragraph.ts';

export type PathAlign = 'start' | 'center' | 'end';

/** RSXforms (scos, ssin, tx, ty) and opacity for every glyph, in run order. */
export type PathPlacement = { xf: number[]; alpha: number[]; ink: Rect | null };

/** Position and unit tangent at distance s along the path's contours, laid end to end. */
function posTan(measure: PathMeasure, s: number): [number, number, number, number] {
  let rest = s;
  for (const c of measure.contours) {
    if (rest <= c.length) {
      const v = c.measure.getPosTan(rest);
      return [v[0] as number, v[1] as number, v[2] as number, v[3] as number];
    }
    rest -= c.length;
  }
  const last = measure.contours[measure.contours.length - 1];
  const v = last === undefined ? [0, 0, 1, 0] : last.measure.getPosTan(last.length);
  return [v[0] as number, v[1] as number, v[2] as number, v[3] as number];
}

/**
 * Place a single-line paragraph on a path. `poseOf(run, glyph)` gives each
 * glyph's kinetic pose (or null at rest).
 */
export function placeOnPath(
  sp: ShapedParagraph,
  measure: PathMeasure,
  offset: number,
  align: PathAlign,
  poseOf: (run: number, glyph: number) => Pose | null,
): PathPlacement {
  const line = sp.lines[0];
  const lineLeft = line?.left ?? 0;
  const lineWidth = line?.width ?? sp.longestLine;
  const baseline = line?.glyphBaseline ?? 0;
  const start =
    align === 'start'
      ? offset
      : align === 'center'
        ? (measure.length - lineWidth) / 2 + offset
        : measure.length - lineWidth + offset;
  const xf: number[] = [];
  const alpha: number[] = [];
  let l = Number.POSITIVE_INFINITY;
  let t = Number.POSITIVE_INFINITY;
  let r = Number.NEGATIVE_INFINITY;
  let b = Number.NEGATIVE_INFINITY;
  for (const [ri, run] of sp.runs.entries()) {
    const n = run.glyphs.length;
    for (let g = 0; g < n; g++) {
      const x0 = run.positions[2 * g] as number;
      const x1 = g + 1 < n ? (run.positions[2 * g + 2] as number) : run.end;
      const advance = x1 - x0;
      const s = start + (x0 + advance / 2 - lineLeft);
      const pose = poseOf(ri, g);
      const opacity = pose?.opacity ?? 1;
      if (run.line !== 0 || s < 0 || s > measure.length || opacity <= 0) {
        xf.push(0, 0, 0, 0);
        alpha.push(0);
        continue;
      }
      const [px, py, tx, ty] = posTan(measure, s);
      const len = Math.hypot(tx, ty) || 1;
      let ux = tx / len;
      let uy = ty / len;
      // Offsets in the tangent frame: x along the path, y across it (down for a left-to-right path).
      const qx = px + (pose === null ? 0 : ux * pose.x - uy * pose.y);
      const qy = py + (pose === null ? 0 : uy * pose.x + ux * pose.y);
      if (pose !== null && pose.rotation !== 0) {
        const a = (pose.rotation * Math.PI) / 180;
        const c = Math.cos(a);
        const sn = Math.sin(a);
        [ux, uy] = [ux * c - uy * sn, ux * sn + uy * c];
      }
      const k = pose?.scale ?? 1;
      const c = ux * k;
      const sn = uy * k;
      const dy = (run.positions[2 * g + 1] as number) - baseline;
      const xform = [c, sn, qx - c * (advance / 2) - sn * dy, qy - sn * (advance / 2) + c * dy] as const;
      xf.push(...xform);
      alpha.push(opacity);
      // Ink: the glyph's box relative to its origin, through the xform.
      const gl = (run.ink[4 * g] as number) - x0;
      const gt = (run.ink[4 * g + 1] as number) - (run.positions[2 * g + 1] as number);
      const gr = (run.ink[4 * g + 2] as number) - x0;
      const gb = (run.ink[4 * g + 3] as number) - (run.positions[2 * g + 1] as number);
      if (!(gr > gl && gb > gt)) continue;
      for (const [u, v] of [
        [gl, gt],
        [gr, gt],
        [gl, gb],
        [gr, gb],
      ] as const) {
        const X = xform[0] * u - xform[1] * v + xform[2];
        const Y = xform[1] * u + xform[0] * v + xform[3];
        if (X < l) l = X;
        if (Y < t) t = Y;
        if (X > r) r = X;
        if (Y > b) b = Y;
      }
    }
  }
  return { xf, alpha, ink: r > l ? { x: l, y: t, width: r - l, height: b - t } : null };
}
