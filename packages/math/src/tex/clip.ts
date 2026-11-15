/**
 * Clipping glyph contours to an axis-aligned box, for the pieces MathJax cuts
 * with nested <svg> viewports (the straight middle parts of stretched braces
 * and arrows). Each contour is flattened (lines stay exact, curves become 16
 * chords per segment) and clipped with Sutherland-Hodgman, which is exact for
 * a convex clip region.
 */
import { type Contour, cubicAt, type Seg } from '@omni/vector';

/** [minX, minY, maxX, maxY]. */
export type Clip = [number, number, number, number];

const isLine = (s: Readonly<Seg>): boolean => {
  const cross = (x: number, y: number) => (s[6] - s[0]) * (y - s[1]) - (s[7] - s[1]) * (x - s[0]);
  const len = Math.hypot(s[6] - s[0], s[7] - s[1]);
  const tol = 1e-9 * Math.max(1, len * len);
  return Math.abs(cross(s[2], s[3])) <= tol && Math.abs(cross(s[4], s[5])) <= tol;
};

function flatten(c: Contour): [number, number][] {
  const pts: [number, number][] = [];
  for (const s of c.segs) {
    if (isLine(s)) {
      pts.push([s[0], s[1]]);
      continue;
    }
    for (let i = 0; i < 16; i++) pts.push(cubicAt(s, i / 16));
  }
  return pts;
}

function clipPolygon(pts: [number, number][], clip: Clip): [number, number][] {
  let out = pts;
  const edges: [(p: [number, number]) => number, number][] = [
    [(p) => p[0], clip[0]],
    [(p) => -p[0], -clip[2]],
    [(p) => p[1], clip[1]],
    [(p) => -p[1], -clip[3]],
  ];
  for (const [f, limit] of edges) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const a = input[i] as [number, number];
      const b = input[(i + 1) % input.length] as [number, number];
      const fa = f(a) - limit;
      const fb = f(b) - limit;
      if (fa >= 0) out.push(a);
      if (fa >= 0 !== fb >= 0) {
        const t = fa / (fa - fb);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    if (out.length === 0) break;
  }
  return out;
}

const line = (a: [number, number], b: [number, number]): Seg => [
  a[0],
  a[1],
  a[0] + (b[0] - a[0]) / 3,
  a[1] + (b[1] - a[1]) / 3,
  a[0] + ((b[0] - a[0]) * 2) / 3,
  a[1] + ((b[1] - a[1]) * 2) / 3,
  b[0],
  b[1],
];

/** The parts of closed contours inside the box, as line contours. */
export function clipContours(contours: readonly Contour[], clip: Clip): Contour[] {
  const out: Contour[] = [];
  for (const c of contours) {
    const pts = clipPolygon(flatten(c), clip);
    if (pts.length < 3) continue;
    out.push({ closed: true, segs: pts.map((p, i) => line(p, pts[(i + 1) % pts.length] as [number, number])) });
  }
  return out;
}
