/**
 * Path morphing between arbitrary SVG paths. The idea comes from Manim and
 * flubber (not their code): turn both paths into cubic contours, pair the
 * contours (surplus ones shrink into, or grow out of, their nearest
 * partner), give each pair the same number of segments by repeatedly
 * splitting the longest segment at half its arc length, then rotate (and if
 * closer, reverse) one contour so corresponding points are as near as
 * possible. Progress interpolates the control points; progress 0 and 1 return
 * the source strings themselves, so the end frames are exact.
 */
import {
  type Contour,
  contourArea,
  contourBounds,
  formatContours,
  parsePath,
  reverseContour,
  type Seg,
  segLength,
  splitCubic,
  tAtFraction,
} from './data.ts';

export type MorphOptions = {
  /** Cubic segments per contour pair after alignment. Default: the larger of the two counts, and at least 8. */
  segments?: number;
  /** Decimal places in the in-between paths. Default 3. */
  decimals?: number;
};

/** A morph between two paths: call it with progress 0..1 to get path data. */
export type Morph = {
  (progress: number): string;
  readonly from: string;
  readonly to: string;
  /** The number of contour pairs, counting contours that only shrink or only grow. */
  readonly contours: number;
};

type Pair = { a: Seg[]; b: Seg[]; closed: boolean };

const centroidOf = (c: Contour): [number, number] => {
  const bounds = contourBounds([c]);
  return bounds === null ? [0, 0] : [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2];
};

/** A contour that sits on one point: what a surplus contour shrinks to or grows from. */
function pointContour(at: [number, number], segments: number, closed: boolean): Contour {
  const s: Seg = [at[0], at[1], at[0], at[1], at[0], at[1], at[0], at[1]];
  return { closed, segs: Array.from({ length: segments }, () => [...s] as Seg) };
}

/** Split the longest segments at half their arc length until there are `count`. */
function subdivide(segs: readonly Seg[], count: number): Seg[] {
  const out = segs.map((s) => [...s] as Seg);
  const lengths = out.map(segLength);
  while (out.length < count) {
    let longest = 0;
    for (let i = 1; i < out.length; i++) if ((lengths[i] as number) > (lengths[longest] as number)) longest = i;
    const seg = out[longest] as Seg;
    const [first, second] = splitCubic(seg, tAtFraction(seg, 0.5));
    out.splice(longest, 1, first, second);
    const len = lengths[longest] as number;
    lengths.splice(longest, 1, len / 2, len / 2);
  }
  return out;
}

/** Sum of squared distances between the start points of a[i] and b[(i + shift) % n]. */
function cost(a: readonly Seg[], b: readonly Seg[], shift: number): number {
  const n = a.length;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const p = a[i] as Seg;
    const q = b[(i + shift) % n] as Seg;
    const dx = p[0] - q[0];
    const dy = p[1] - q[1];
    sum += dx * dx + dy * dy;
  }
  return sum;
}

/** Rotate (closed contours) and reverse `b` for the least total distance to `a`. Ties keep the original order. */
function align(a: readonly Seg[], b: Contour, closed: boolean): Seg[] {
  const forward = b.segs;
  const backward = reverseContour(b).segs;
  let best = forward;
  let bestShift = 0;
  let bestCost = Number.POSITIVE_INFINITY;
  for (const candidate of [forward, backward]) {
    // An open contour keeps its first point; only its direction can change.
    const shifts = closed ? candidate.length : 1;
    for (let shift = 0; shift < shifts; shift++) {
      const c = cost(a, candidate, shift);
      if (c < bestCost - 1e-9) {
        bestCost = c;
        best = candidate;
        bestShift = shift;
      }
    }
  }
  return [...best.slice(bestShift), ...best.slice(0, bestShift)];
}

type Info = { contour: Contour; center: [number, number]; size: number };

const info = (contour: Contour): Info => ({
  contour,
  center: centroidOf(contour),
  size: Math.sqrt(Math.abs(contourArea(contour))),
});

/** Pair contours greedily by closeness of centers and sizes. Returns pairs sorted by the `from` index. */
function pairUp(from: readonly Info[], to: readonly Info[]): [number, number][] {
  const candidates: { i: number; j: number; cost: number }[] = [];
  for (let i = 0; i < from.length; i++) {
    for (let j = 0; j < to.length; j++) {
      const a = from[i] as Info;
      const b = to[j] as Info;
      candidates.push({
        i,
        j,
        cost: Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1]) + Math.abs(a.size - b.size),
      });
    }
  }
  candidates.sort((p, q) => p.cost - q.cost || p.i - q.i || p.j - q.j);
  const usedFrom = new Set<number>();
  const usedTo = new Set<number>();
  const pairs: [number, number][] = [];
  for (const c of candidates) {
    if (usedFrom.has(c.i) || usedTo.has(c.j)) continue;
    usedFrom.add(c.i);
    usedTo.add(c.j);
    pairs.push([c.i, c.j]);
  }
  return pairs.sort((p, q) => p[0] - q[0]);
}

const nearest = (to: [number, number], among: readonly Info[]): [number, number] => {
  let best = among[0]?.center ?? to;
  let bestD = Number.POSITIVE_INFINITY;
  for (const candidate of among) {
    const d = Math.hypot(candidate.center[0] - to[0], candidate.center[1] - to[1]);
    if (d < bestD) {
      bestD = d;
      best = candidate.center;
    }
  }
  return best;
};

function prepare(fromD: string, toD: string, options: MorphOptions): Pair[] {
  const from = parsePath(fromD).map(info);
  const to = parsePath(toD).map(info);
  const pairs: { a: Contour; b: Contour }[] = [];
  if (from.length === 0 && to.length === 0) return [];
  const matched = from.length === 0 || to.length === 0 ? [] : pairUp(from, to);
  const usedFrom = new Set(matched.map((p) => p[0]));
  const usedTo = new Set(matched.map((p) => p[1]));
  for (const [i, j] of matched) pairs.push({ a: (from[i] as Info).contour, b: (to[j] as Info).contour });
  // Surplus contours of the source collapse into the nearest target contour, and surplus target contours grow out of the nearest source contour.
  const everyCenter = (infos: readonly Info[]): [number, number] => {
    const all = contourBounds(infos.map((x) => x.contour));
    return all === null ? [0, 0] : [(all[0] + all[2]) / 2, (all[1] + all[3]) / 2];
  };
  from.forEach((f, i) => {
    if (usedFrom.has(i)) return;
    const at = to.length === 0 ? everyCenter(from) : nearest(f.center, to);
    pairs.push({ a: f.contour, b: pointContour(at, 1, f.contour.closed) });
  });
  to.forEach((t, j) => {
    if (usedTo.has(j)) return;
    const at = from.length === 0 ? everyCenter(to) : nearest(t.center, from);
    pairs.push({ a: pointContour(at, 1, t.contour.closed), b: t.contour });
  });
  const minSegments = options.segments ?? 8;
  return pairs.map(({ a, b }) => {
    const closed = a.closed || b.closed;
    const count = Math.max(minSegments, options.segments ?? 0, a.segs.length, b.segs.length);
    const sa = subdivide(a.segs, count);
    const sb = subdivide(b.segs, count);
    return { a: sa, b: align(sa, { closed, segs: sb }, closed), closed };
  });
}

const CACHE_LIMIT = 48;
const cache = new Map<string, Pair[]>();

function prepared(fromD: string, toD: string, options: MorphOptions): Pair[] {
  const key = `${options.segments ?? ''}|${fromD}|${toD}`;
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const made = prepare(fromD, toD, options);
  cache.set(key, made);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  return made;
}

function blend(pairs: readonly Pair[], u: number, decimals: number): string {
  const contours: Contour[] = pairs.map((pair) => ({
    closed: pair.closed,
    segs: pair.a.map((s, i) => {
      const t = pair.b[i] as Seg;
      const out = new Array<number>(8) as Seg;
      for (let k = 0; k < 8; k++) out[k] = (s[k] as number) + ((t[k] as number) - (s[k] as number)) * u;
      return out;
    }),
  }));
  return formatContours(contours, decimals);
}

/**
 * A morph from one path to another. `morph(a, b)(0)` is `a` and `morph(a, b)(1)` is `b`, as the same strings.
 * Throws OMNI_VECTOR_BAD_PATH when either path does not parse.
 */
export function morph(fromD: string, toD: string, options: MorphOptions = {}): Morph {
  const pairs = prepared(fromD, toD, options);
  const decimals = options.decimals ?? 3;
  const fn = (progress: number): string => {
    if (!(progress > 0)) return fromD;
    if (progress >= 1) return toD;
    return blend(pairs, progress, decimals);
  };
  return Object.assign(fn, { from: fromD, to: toD, contours: pairs.length });
}

/** The in-between path at one progress. */
export function morphPaths(fromD: string, toD: string, progress: number, options: MorphOptions = {}): string {
  return morph(fromD, toD, options)(progress);
}
