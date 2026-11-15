/**
 * Adaptive sampling of curves, with discontinuity detection. A curve is a
 * function from a parameter to a point in local pixels (or null where it is
 * undefined). The parameter range is cut into equal steps, and each step is
 * split in half while its midpoint strays from the chord by more than the
 * tolerance (high curvature), down to a maximum depth. A step that is still
 * not flat at the deepest level, or that has an undefined end, is tested for a
 * break: bisecting toward the larger jump, a continuous curve's jump shrinks
 * to nothing, while a pole or a jump stays large. Breaks split the curve into
 * pieces, so no line is ever drawn across an asymptote. Pieces are then cut to
 * the visible box.
 */
import type { Vec } from './frame.ts';

export type SampleOptions = {
  /** Equal steps before refining (default 64). */
  samples?: number;
  /** Halvings per step at most (default 12). */
  depth?: number;
  /** Largest distance from a chord to the curve, in pixels (default 0.25). */
  tolerance?: number;
  /** The visible box in local pixels: [x0, y0, x1, y1]. Pieces are cut to it (grown by `margin`). */
  clip?: [number, number, number, number];
  margin?: number;
  /** Longest chord kept without splitting, in pixels (default 32). */
  maxChord?: number;
};

export type Sampled = {
  /** Polylines in local pixels. */
  pieces: Vec[][];
  /** Parameters where the curve breaks (poles, jumps, undefined stretches), in order. */
  breaks: number[];
  /** Curve evaluations made. */
  evaluations: number;
};

type Point = Vec | null;

const finite = (p: Point): p is Vec => p !== null && Number.isFinite(p[0]) && Number.isFinite(p[1]);

function chordDistance(a: Vec, m: Vec, b: Vec): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = Math.hypot(dx, dy);
  if (l < 1e-12) return Math.hypot(m[0] - a[0], m[1] - a[1]);
  return Math.abs(dx * (a[1] - m[1]) - dy * (a[0] - m[0])) / l;
}

/** Both ends on the same far side of the box: nothing between them can be seen. */
function bothOutside(a: Vec, b: Vec, m: Vec, box: [number, number, number, number] | undefined, pad: number): boolean {
  if (box === undefined) return false;
  const [x0, y0, x1, y1] = box;
  for (const [lo, hi, k] of [
    [x0 - pad, x1 + pad, 0],
    [y0 - pad, y1 + pad, 1],
  ] as const) {
    if (a[k] < lo && b[k] < lo && m[k] < lo) return true;
    if (a[k] > hi && b[k] > hi && m[k] > hi) return true;
  }
  return false;
}

export function sampleCurve(curve: (s: number) => Point, s0: number, s1: number, options: SampleOptions = {}): Sampled {
  const n = Math.max(2, Math.floor(options.samples ?? 64));
  const depth = Math.max(0, Math.floor(options.depth ?? 12));
  const tol = options.tolerance ?? 0.25;
  const clip = options.clip;
  const margin = options.margin ?? 4;
  const maxChord = options.maxChord ?? 32;
  let evaluations = 0;
  const at = (s: number): Point => {
    evaluations++;
    const p = curve(s);
    return finite(p) ? p : null;
  };
  const pieces: Vec[][] = [];
  const breaks: number[] = [];
  let current: Vec[] = [];
  const flush = () => {
    if (current.length > 1) pieces.push(current);
    current = [];
  };
  const push = (p: Vec) => {
    const last = current[current.length - 1];
    if (last === undefined || last[0] !== p[0] || last[1] !== p[1]) current.push(p);
  };
  const brk = (where: number) => {
    // Only a break that ends a drawn piece counts; a run of undefined steps is one gap.
    if (current.length > 0) breaks.push(where);
    flush();
  };

  /**
   * Where the curve really breaks between sa and sb, or null when it joins up as the gap shrinks. Bisects toward
   * the larger jump, or toward the edge between defined and undefined values.
   */
  const jumps = (sa: number, pa: Point, sb: number, pb: Point): number | null => {
    let a = sa;
    let b = sb;
    let qa = pa;
    let qb = pb;
    for (let i = 0; i < 80; i++) {
      if (qa !== null && qb !== null && Math.hypot(qb[0] - qa[0], qb[1] - qa[1]) <= tol) return null;
      if (b - a <= Math.max(Math.abs(a), Math.abs(b), 1) * 1e-15) break;
      const m = (a + b) / 2;
      const qm = at(m);
      const left =
        qa === null || qb === null
          ? (qm === null) === (qb === null)
          : qm === null || Math.hypot(qm[0] - qa[0], qm[1] - qa[1]) >= Math.hypot(qb[0] - qm[0], qb[1] - qm[1]);
      if (left) {
        b = m;
        qb = qm;
      } else {
        a = m;
        qa = qm;
      }
    }
    return (a + b) / 2;
  };

  const refine = (sa: number, pa: Point, sb: number, pb: Point, level: number): void => {
    const sm = (sa + sb) / 2;
    const pm = at(sm);
    if (pa === null && pb === null && pm === null) {
      // Undefined across the whole step (sqrt of a negative, say): a gap, not worth refining.
      brk((sa + sb) / 2);
      return;
    }
    if (pa !== null && pb !== null && pm !== null) {
      // Flat means close to the chord and short: a long chord can pass near its own midpoint while it jumps a pole.
      const short = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) <= maxChord;
      const flat = (short && chordDistance(pa, pm, pb) <= tol) || bothOutside(pa, pb, pm, clip, margin);
      if (flat) {
        push(pm);
        push(pb);
        return;
      }
    }
    if (level < depth) {
      refine(sa, pa, sm, pm, level + 1);
      refine(sm, pm, sb, pb, level + 1);
      return;
    }
    // Deepest level and still not flat, or undefined somewhere: a break unless the curve joins up.
    const where = jumps(sa, pa, sb, pb);
    if (where === null) {
      if (pm !== null) push(pm);
      push(pb as Vec);
      return;
    }
    brk(where);
    if (pb !== null) push(pb);
  };

  let sa = s0;
  let pa = at(sa);
  if (pa !== null) push(pa);
  for (let i = 1; i <= n; i++) {
    const sb = i === n ? s1 : s0 + ((s1 - s0) * i) / n;
    const pb = at(sb);
    refine(sa, pa, sb, pb, 0);
    sa = sb;
    pa = pb;
  }
  flush();
  const cut = clip === undefined ? pieces : pieces.flatMap((p) => clipPolyline(p, grow(clip, margin)));
  return { pieces: cut, breaks, evaluations };
}

const grow = (b: [number, number, number, number], m: number): [number, number, number, number] => [
  b[0] - m,
  b[1] - m,
  b[2] + m,
  b[3] + m,
];

/** Cut a polyline to a box: the parts inside, with points added where it crosses the edges. */
export function clipPolyline(line: readonly Vec[], box: [number, number, number, number]): Vec[][] {
  const [x0, y0, x1, y1] = box;
  const out: Vec[][] = [];
  let cur: Vec[] = [];
  const add = (p: Vec) => {
    const last = cur[cur.length - 1];
    if (last === undefined || last[0] !== p[0] || last[1] !== p[1]) cur.push(p);
  };
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1] as Vec;
    const b = line[i] as Vec;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    let t0 = 0;
    let t1 = 1;
    let visible = true;
    for (const [p, q] of [
      [-dx, a[0] - x0],
      [dx, x1 - a[0]],
      [-dy, a[1] - y0],
      [dy, y1 - a[1]],
    ] as const) {
      if (p === 0) {
        if (q < 0) visible = false;
        continue;
      }
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
    }
    if (!visible || t0 > t1) {
      if (cur.length > 1) out.push(cur);
      cur = [];
      continue;
    }
    const pa: Vec = t0 === 0 ? a : [a[0] + dx * t0, a[1] + dy * t0];
    const pb: Vec = t1 === 1 ? b : [a[0] + dx * t1, a[1] + dy * t1];
    if (t0 > 0 && cur.length > 0) {
      if (cur.length > 1) out.push(cur);
      cur = [];
    }
    add(pa);
    add(pb);
    if (t1 < 1) {
      if (cur.length > 1) out.push(cur);
      cur = [];
    }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}
