/**
 * Drawing a construction: each evaluated element becomes marks (strokes,
 * fills, dots) and, when it has a label, a label request with candidate
 * positions. Marks carry the element's build progress, and the same geometry
 * becomes the obstacles labels avoid.
 */
import type { Evaluated, Shape, Vec } from './construct.ts';
import { type Box, fanDirections, type Obstacles, offsetCenter } from './labels.ts';

/** An element color that defers to the node's paint. */
export const DEFAULT = '\u0000default';

export type Style = {
  /** Colors: a color string, null for none, or DEFAULT for the node's paint. */
  stroke: string | null;
  fill: string | null;
  width: number;
  dash: number[] | null;
  pointRadius: number;
  angleRadius: number;
  labelColor: string | null;
  labelSize: number;
  opacity: number;
};

export type Mark =
  | { type: 'stroke'; index: number; d: string; length: number; progress: number; style: Style }
  | { type: 'fill'; index: number; d: string; progress: number; style: Style }
  | { type: 'dot'; index: number; c: Vec; r: number; progress: number; style: Style };

const f = (v: number): string => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};

const polyline = (pts: readonly Vec[], closed = false): string =>
  pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${f(p[0])} ${f(p[1])}`).join('') + (closed ? 'Z' : '');

const pathLength = (pts: readonly Vec[], closed = false): number => {
  let sum = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as Vec;
    const b = pts[i] as Vec;
    sum += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  if (closed && pts.length > 2) {
    const a = pts[pts.length - 1] as Vec;
    const b = pts[0] as Vec;
    sum += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return sum;
};

/** Points along an arc, at most `step` radians apart. */
function arcPoints(c: Vec, r: number, a0: number, sweep: number, step = Math.PI / 48): Vec[] {
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / step) + 1);
  return Array.from({ length: n }, (_, i) => {
    const a = a0 + (sweep * i) / (n - 1);
    return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)] as Vec;
  });
}

/** Path data of an arc with SVG arc commands (exact circles), split in halves so each command is unambiguous. */
function arcPath(c: Vec, r: number, a0: number, sweep: number, closed = false): string {
  const at = (a: number): Vec => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
  const parts = Math.max(1, Math.ceil(Math.abs(sweep) / Math.PI));
  const p0 = at(a0);
  let d = `M${f(p0[0])} ${f(p0[1])}`;
  for (let i = 1; i <= parts; i++) {
    const p = at(a0 + (sweep * i) / parts);
    d += `A${f(r)} ${f(r)} 0 0 ${sweep >= 0 ? 1 : 0} ${f(p[0])} ${f(p[1])}`;
  }
  return closed ? `${d}Z` : d;
}

/** Clip the parameter range of a line to a box. Null when it misses. */
function clipLine(p: Vec, d: Vec, t0: number, t1: number, box: Box): [number, number] | null {
  let lo = t0;
  let hi = t1;
  for (const [pd, q0, q1] of [
    [d[0], box.x0 - p[0], box.x1 - p[0]],
    [d[1], box.y0 - p[1], box.y1 - p[1]],
  ] as const) {
    if (Math.abs(pd) < 1e-12) {
      if (q0 > 0 || q1 < 0) return null;
      continue;
    }
    const a = q0 / pd;
    const b = q1 / pd;
    lo = Math.max(lo, Math.min(a, b));
    hi = Math.min(hi, Math.max(a, b));
  }
  return hi > lo ? [lo, hi] : null;
}

const pointAt = (p: Vec, d: Vec, t: number): Vec => [p[0] + d[0] * t, p[1] + d[1] * t];
const unit = (v: Vec): Vec => {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
};

export type LabelItem = {
  index: number;
  tex: string;
  style: Style;
  progress: number;
  /** Candidate centers for a label box of w x h, most preferred first. */
  candidates: (w: number, h: number) => Vec[];
};

export type Drawn = { marks: Mark[]; obstacles: Obstacles; labels: LabelItem[] };

type Item = { e: Evaluated; index: number; style: Style; progress: number };

/** Marks, obstacles and label requests of the evaluated elements. `centroid` orients labels away from the figure. */
export function drawConstruction(items: readonly Item[], extent: Box, centroid: Vec, gap: number): Drawn {
  const marks: Mark[] = [];
  const obstacles: Obstacles = { segments: [], discs: [] };
  const labels: Drawn['labels'] = [];
  const addPolyline = (pts: readonly Vec[], width: number, closed = false) => {
    for (let i = 1; i < pts.length; i++) {
      obstacles.segments.push({ a: pts[i - 1] as Vec, b: pts[i] as Vec, width });
    }
    if (closed && pts.length > 2) obstacles.segments.push({ a: pts[pts.length - 1] as Vec, b: pts[0] as Vec, width });
  };
  const away = (p: Vec): number => {
    const dx = p[0] - centroid[0];
    const dy = p[1] - centroid[1];
    return dx === 0 && dy === 0 ? -Math.PI / 4 : Math.atan2(dy, dx);
  };
  for (const { e, index, style, progress } of items) {
    const s = e.shape as Shape;
    const label = e.element.label;
    const request = (candidates: (w: number, h: number) => Vec[]) => {
      if (label !== undefined && label !== '') labels.push({ index, tex: label, style, progress, candidates });
    };
    switch (s.kind) {
      case 'point': {
        const isLabel = e.element.kind === 'label';
        if (!isLabel) {
          marks.push({ type: 'dot', index, c: s.p, r: style.pointRadius, progress, style });
          obstacles.discs.push({ c: s.p, r: style.pointRadius });
        }
        const r = isLabel ? 0 : style.pointRadius;
        const fan = fanDirections(away(s.p), 16);
        request((w, h) => [
          ...(isLabel ? [s.p] : []),
          ...[1, 2.5, 4.5].flatMap((k) => fan.map((u) => offsetCenter(s.p, u, r + gap * k, w, h))),
        ]);
        break;
      }
      case 'line': {
        const range = clipLine(s.p, s.d, s.t0, s.t1, extent);
        if (range === null) break;
        const a = pointAt(s.p, s.d, range[0]);
        const b = pointAt(s.p, s.d, range[1]);
        marks.push({
          type: 'stroke',
          index,
          d: polyline([a, b]),
          length: Math.hypot(b[0] - a[0], b[1] - a[1]),
          progress,
          style,
        });
        addPolyline([a, b], style.width);
        const tick = e.element.marks ?? 0;
        const dir = unit(s.d);
        const normal: Vec = [-dir[1], dir[0]];
        const mid = pointAt(a, [b[0] - a[0], b[1] - a[1]], 0.5);
        if (tick > 0 && e.element.kind === 'segment') {
          const pts: string[] = [];
          for (let k = 0; k < tick; k++) {
            const off = (k - (tick - 1) / 2) * 6;
            const c = pointAt(mid, dir, off);
            const p = pointAt(c, normal, -8);
            const q = pointAt(c, normal, 8);
            pts.push(polyline([p, q]));
          }
          marks.push({ type: 'stroke', index, d: pts.join(''), length: 16 * tick, progress, style });
        }
        // Segments label at their middle, lines and rays near their far visible end.
        const at = e.element.kind === 'segment' ? mid : pointAt(a, [b[0] - a[0], b[1] - a[1]], 0.85);
        const side = Math.sign(normal[0] * (at[0] - centroid[0]) + normal[1] * (at[1] - centroid[1])) || 1;
        request((w, h) =>
          [1, 3].flatMap((k) =>
            [0, -0.22, 0.22, -0.38, 0.38].flatMap((along) => {
              const c = pointAt(at, [b[0] - a[0], b[1] - a[1]], e.element.kind === 'segment' ? along : along / 4);
              const off = gap * k + style.width / 2;
              return [
                offsetCenter(c, [normal[0] * side, normal[1] * side], off, w, h),
                offsetCenter(c, [-normal[0] * side, -normal[1] * side], off, w, h),
              ];
            }),
          ),
        );
        break;
      }
      case 'circle':
      case 'arc': {
        const a0 = s.kind === 'arc' ? s.a0 : 0;
        const sweep = s.kind === 'arc' ? s.sweep : 2 * Math.PI;
        const pts = arcPoints(s.c, s.r, a0, sweep);
        marks.push({
          type: 'stroke',
          index,
          d: s.kind === 'circle' ? arcPath(s.c, s.r, 0, 2 * Math.PI, true) : arcPath(s.c, s.r, a0, sweep),
          length: Math.abs(sweep) * s.r,
          progress,
          style,
        });
        addPolyline(pts, style.width);
        const mid = a0 + sweep / 2;
        request((w, h) =>
          fanDirections(s.kind === 'arc' ? mid : -Math.PI / 4).map((u) =>
            offsetCenter([s.c[0] + u[0] * s.r, s.c[1] + u[1] * s.r], u, gap + style.width / 2, w, h),
          ),
        );
        break;
      }
      case 'polygon': {
        const closed = s.points.length > 2;
        if (style.fill !== null && closed) {
          marks.push({ type: 'fill', index, d: polyline(s.points, true), progress, style });
        }
        marks.push({
          type: 'stroke',
          index,
          d: polyline(s.points, closed),
          length: pathLength(s.points, closed),
          progress,
          style,
        });
        addPolyline(s.points, style.width, closed);
        const c: Vec = [
          s.points.reduce((sum, p) => sum + p[0], 0) / s.points.length,
          s.points.reduce((sum, p) => sum + p[1], 0) / s.points.length,
        ];
        request(() => [c, ...fanDirections(-Math.PI / 2).map((u) => pointAt(c, u, gap * 2))]);
        break;
      }
      case 'angle': {
        const r = style.angleRadius;
        const right =
          e.element.right === true ||
          ((e.element.right ?? 'auto') === 'auto' && Math.abs(Math.abs(s.sweep) - Math.PI / 2) < 0.5 * (Math.PI / 180));
        const v = s.vertex;
        let outline: Vec[];
        let d: string;
        if (right) {
          const k = r * 0.6;
          const u0: Vec = [Math.cos(s.a0), Math.sin(s.a0)];
          const u1: Vec = [Math.cos(s.a0 + s.sweep), Math.sin(s.a0 + s.sweep)];
          outline = [pointAt(v, u0, k), pointAt(pointAt(v, u0, k), u1, k), pointAt(v, u1, k)];
          d = polyline(outline);
        } else {
          outline = arcPoints(v, r, s.a0, s.sweep);
          d = arcPath(v, r, s.a0, s.sweep);
        }
        if (style.fill !== null) {
          marks.push({ type: 'fill', index, d: `M${f(v[0])} ${f(v[1])}${d.replace(/^M/, 'L')}Z`, progress, style });
        }
        marks.push({ type: 'stroke', index, d, length: pathLength(outline), progress, style });
        addPolyline(outline, style.width);
        const ticks = e.element.marks ?? 0;
        if (ticks > 0 && !right) {
          const parts: string[] = [];
          for (let k = 0; k < ticks; k++) {
            const a = s.a0 + s.sweep * (0.5 + (k - (ticks - 1) / 2) * (0.12 * Math.sign(s.sweep)));
            const u: Vec = [Math.cos(a), Math.sin(a)];
            parts.push(polyline([pointAt(v, u, r - 7), pointAt(v, u, r + 7)]));
          }
          marks.push({ type: 'stroke', index, d: parts.join(''), length: 14 * ticks, progress, style });
        }
        const mid = s.a0 + s.sweep / 2;
        request((w, h) =>
          [0, 0.18, -0.18].flatMap((da) => {
            const u: Vec = [Math.cos(mid + da * s.sweep), Math.sin(mid + da * s.sweep)];
            return [offsetCenter(v, u, r + gap, w, h), offsetCenter(v, u, r + gap * 3, w, h)];
          }),
        );
        break;
      }
    }
  }
  return { marks, obstacles, labels };
}
