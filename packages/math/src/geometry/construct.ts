/**
 * Geometry as a construction graph. Elements are listed in order; each one is
 * either free (a point at coordinates) or built from earlier elements
 * (midpoints, intersections, perpendiculars, tangents ...). Evaluating the
 * list with a set of values (the node's `values`) gives every element's
 * geometry, so when a free point or a value animates, everything built on it
 * follows. Numbers in an element may be expressions over the values.
 * Constructions that have no answer at some moment (parallel lines meeting, a
 * tangent from inside a circle) give null, and so does everything built on
 * them, instead of failing.
 */

import { mathError } from '../errors.ts';
import { compileExpr, type Scope } from '../expr.ts';

export type Vec = [number, number];

/** A number or an expression over the values. */
export type Num = number | string;

/** The element kinds a construction understands. */
export const ELEMENT_KINDS = [
  'point',
  'midpoint',
  'intersection',
  'foot',
  'line',
  'segment',
  'ray',
  'perpendicular',
  'parallel',
  'tangent',
  'circle',
  'arc',
  'polygon',
  'angle',
  'label',
] as const;
export type ElementKind = (typeof ELEMENT_KINDS)[number];

/** One element of a construction, as JSON. Which fields apply depends on `kind` (see math.md). */
export type Element = {
  id: string;
  kind: ElementKind;
  at?: [Num, Num] | string;
  on?: string;
  t?: Num;
  of?: string | [string, string];
  which?: number;
  from?: string;
  to?: string;
  through?: string | [string, string];
  center?: string;
  radius?: Num;
  start?: Num;
  end?: Num;
  points?: string[];
  right?: boolean | 'auto';
  marks?: number;
  hidden?: boolean;
  label?: string;
  step?: number;
  draw?: Num;
  stroke?: string;
  fill?: string | null;
  width?: Num;
  dash?: number[];
  labelColor?: string;
  labelSize?: Num;
  opacity?: Num;
};

/** Geometry of an element, or null when it is undefined at these values. */
export type Shape =
  | { kind: 'point'; p: Vec }
  /** A line through p with direction d; t in [t0, t1] (infinite ends for lines, 0..1 for segments with d = q - p). */
  | { kind: 'line'; p: Vec; d: Vec; t0: number; t1: number }
  | { kind: 'circle'; c: Vec; r: number }
  /** An arc from angle a0 sweeping by `sweep` radians (positive turns clockwise on screen). */
  | { kind: 'arc'; c: Vec; r: number; a0: number; sweep: number }
  | { kind: 'polygon'; points: Vec[] }
  | { kind: 'angle'; vertex: Vec; a0: number; sweep: number };

export type Evaluated = { element: Element; shape: Shape | null };

const EPS = 1e-9;
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1]];
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k];
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1];
const cross = (a: Vec, b: Vec): number => a[0] * b[1] - a[1] * b[0];
const len = (a: Vec): number => Math.hypot(a[0], a[1]);

function bad(element: Element | undefined, message: string, index: number): never {
  throw mathError('OMNI_MATH_BAD_CONSTRUCTION', `Element ${element?.id ?? `#${index}`}: ${message}`, {
    path: `elements[${index}]`,
  });
}

/** Evaluate a construction. Throws OMNI_MATH_BAD_CONSTRUCTION for structural mistakes (not for degenerate values). */
export function construct(elements: readonly Element[], values: Scope): Evaluated[] {
  const names = Object.keys(values).sort();
  const shapes = new Map<string, Shape | null>();
  const out: Evaluated[] = [];
  elements.forEach((element, index) => {
    if (element === null || typeof element !== 'object') bad(undefined, 'is not an object.', index);
    if (typeof element.id !== 'string' || element.id === '') bad(element, 'needs an id.', index);
    if (shapes.has(element.id)) bad(element, `the id "${element.id}" is used twice.`, index);
    const num = (v: Num | undefined, field: string, fallback?: number): number => {
      if (v === undefined) {
        if (fallback !== undefined) return fallback;
        bad(element, `needs "${field}".`, index);
      }
      if (typeof v === 'number') return v;
      if (typeof v !== 'string') bad(element, `"${field}" must be a number or an expression.`, index);
      return compileExpr(v, names)(values);
    };
    const ref = (id: unknown, field: string): Shape | null => {
      if (typeof id !== 'string') bad(element, `"${field}" must name an earlier element.`, index);
      if (!shapes.has(id)) bad(element, `"${field}" names "${id}", which is not an earlier element.`, index);
      return shapes.get(id) ?? null;
    };
    const point = (id: unknown, field: string): Vec | null | undefined => {
      const s = ref(id, field);
      if (s === null) return null;
      if (s.kind !== 'point') bad(element, `"${field}" must name a point, and "${String(id)}" is a ${s.kind}.`, index);
      return s.p;
    };
    const lineOf = (id: unknown, field: string): Extract<Shape, { kind: 'line' }> | null => {
      const s = ref(id, field);
      if (s === null) return null;
      if (s.kind !== 'line') bad(element, `"${field}" must name a line, segment or ray.`, index);
      return s;
    };
    const pair = (v: unknown, field: string): [string, string] => {
      if (!Array.isArray(v) || v.length !== 2) bad(element, `"${field}" must be [a, b].`, index);
      return v as [string, string];
    };
    let shape: Shape | null;
    try {
      shape = evaluate(element, { num, ref, point, lineOf, pair, bad: (m) => bad(element, m, index) });
    } catch (error) {
      if ((error as { code?: string }).code === 'OMNI_MATH_BAD_EXPR') {
        throw mathError('OMNI_MATH_BAD_EXPR', `Element ${element.id}: ${(error as Error).message}`, {
          path: `elements[${index}]`,
          cause: error,
        });
      }
      throw error;
    }
    if (shape !== null && !finiteShape(shape)) shape = null;
    shapes.set(element.id, shape);
    out.push({ element, shape });
  });
  return out;
}

type Tools = {
  num(v: Num | undefined, field: string, fallback?: number): number;
  ref(id: unknown, field: string): Shape | null;
  point(id: unknown, field: string): Vec | null | undefined;
  lineOf(id: unknown, field: string): Extract<Shape, { kind: 'line' }> | null;
  pair(v: unknown, field: string): [string, string];
  bad(message: string): never;
};

function evaluate(e: Element, k: Tools): Shape | null {
  switch (e.kind) {
    case 'point':
    case 'label': {
      if (e.on !== undefined) return pointOn(k.ref(e.on, 'on'), k.num(e.t, 't', 0), k);
      if (typeof e.at === 'string') {
        const p = k.point(e.at, 'at');
        return p === null || p === undefined ? null : { kind: 'point', p };
      }
      if (!Array.isArray(e.at) || e.at.length !== 2) return k.bad('needs "at": [x, y], a point id, or "on" and "t".');
      return { kind: 'point', p: [k.num(e.at[0], 'at[0]'), k.num(e.at[1], 'at[1]')] };
    }
    case 'midpoint': {
      if (typeof e.of === 'string') {
        const l = k.lineOf(e.of, 'of');
        if (l === null) return null;
        if (!Number.isFinite(l.t0) || !Number.isFinite(l.t1)) return k.bad('"of" must be a segment or two points.');
        return { kind: 'point', p: add(l.p, mul(l.d, (l.t0 + l.t1) / 2)) };
      }
      const [a, b] = k.pair(e.of, 'of');
      const p = k.point(a, 'of[0]');
      const q = k.point(b, 'of[1]');
      return p && q ? { kind: 'point', p: mul(add(p, q), 0.5) } : null;
    }
    case 'intersection': {
      const [a, b] = k.pair(e.of, 'of');
      const points = intersect(k.ref(a, 'of[0]'), k.ref(b, 'of[1]'), k);
      const p = points[e.which ?? 0];
      return p === undefined ? null : { kind: 'point', p };
    }
    case 'foot': {
      const p = k.point(e.from, 'from');
      const l = k.lineOf(e.to, 'to');
      if (!p || l === null) return null;
      const dd = dot(l.d, l.d);
      if (dd < EPS) return null;
      return { kind: 'point', p: add(l.p, mul(l.d, dot(sub(p, l.p), l.d) / dd)) };
    }
    case 'line':
    case 'segment':
    case 'ray': {
      const [a, b] =
        e.kind === 'line'
          ? k.pair(e.through, 'through')
          : [e.from, e.kind === 'ray' ? (e.through as string | undefined) : e.to];
      const p = k.point(a, e.kind === 'line' ? 'through[0]' : 'from');
      const q = k.point(b, e.kind === 'line' ? 'through[1]' : e.kind === 'ray' ? 'through' : 'to');
      if (!p || !q) return null;
      const d = sub(q, p);
      if (len(d) < EPS && e.kind !== 'segment') return null;
      const [t0, t1] = e.kind === 'segment' ? [0, 1] : e.kind === 'ray' ? [0, Infinity] : [-Infinity, Infinity];
      return { kind: 'line', p, d, t0, t1 };
    }
    case 'perpendicular':
    case 'parallel': {
      const p = k.point(e.through, 'through');
      const l = k.lineOf(e.to, 'to');
      if (!p || l === null || len(l.d) < EPS) return null;
      const u = mul(l.d, 1 / len(l.d));
      return { kind: 'line', p, d: e.kind === 'parallel' ? u : [-u[1], u[0]], t0: -Infinity, t1: Infinity };
    }
    case 'tangent': {
      const c = k.ref(e.to, 'to');
      const p = k.point(e.through, 'through');
      if (c === null || !p) return null;
      if (c.kind !== 'circle' && c.kind !== 'arc') return k.bad('"to" must name a circle or an arc.');
      const v = sub(p, c.c);
      const dist = len(v);
      if (dist < c.r - 1e-6 * Math.max(1, c.r)) return null;
      if (Math.abs(dist - c.r) <= 1e-6 * Math.max(1, c.r)) {
        return { kind: 'line', p, d: [-v[1] / dist, v[0] / dist], t0: -Infinity, t1: Infinity };
      }
      // The two touch points, seen from the center: at angle ±acos(r / dist) from the direction to p.
      const base = Math.atan2(v[1], v[0]);
      const off = Math.acos(c.r / dist);
      const a = base + ((e.which ?? 0) === 0 ? off : -off);
      const touch: Vec = [c.c[0] + c.r * Math.cos(a), c.c[1] + c.r * Math.sin(a)];
      return { kind: 'line', p: touch, d: mul(sub(touch, p), 1 / len(sub(touch, p))), t0: -Infinity, t1: Infinity };
    }
    case 'circle': {
      const c = k.point(e.center, 'center');
      if (!c) return null;
      const r = e.through !== undefined ? throughRadius(c, k.point(e.through, 'through')) : k.num(e.radius, 'radius');
      return r === null || !(r > 0) ? null : { kind: 'circle', c, r };
    }
    case 'arc': {
      const c = k.point(e.center, 'center');
      if (!c) return null;
      if (e.from !== undefined) {
        const p = k.point(e.from, 'from');
        const q = k.point(e.to, 'to');
        if (!p || !q) return null;
        const r = e.radius === undefined ? len(sub(p, c)) : k.num(e.radius, 'radius');
        const a0 = Math.atan2(p[1] - c[1], p[0] - c[0]);
        const a1 = Math.atan2(q[1] - c[1], q[0] - c[0]);
        return r > 0 ? { kind: 'arc', c, r, a0, sweep: shortSweep(a0, a1) } : null;
      }
      const r = k.num(e.radius, 'radius');
      const a0 = (k.num(e.start, 'start', 0) * Math.PI) / 180;
      const a1 = (k.num(e.end, 'end', 360) * Math.PI) / 180;
      return r > 0 ? { kind: 'arc', c, r, a0, sweep: a1 - a0 } : null;
    }
    case 'polygon': {
      if (!Array.isArray(e.points) || e.points.length < 2) return k.bad('needs "points" with at least two point ids.');
      const points: Vec[] = [];
      for (const [i, id] of e.points.entries()) {
        const p = k.point(id, `points[${i}]`);
        if (!p) return null;
        points.push(p);
      }
      return { kind: 'polygon', points };
    }
    case 'angle': {
      const v = k.point(e.at, 'at');
      const a = k.point(e.from, 'from');
      const b = k.point(e.to, 'to');
      if (!v || !a || !b) return null;
      if (len(sub(a, v)) < EPS || len(sub(b, v)) < EPS) return null;
      const a0 = Math.atan2(a[1] - v[1], a[0] - v[0]);
      const a1 = Math.atan2(b[1] - v[1], b[0] - v[0]);
      return { kind: 'angle', vertex: v, a0, sweep: shortSweep(a0, a1) };
    }
    default:
      return k.bad(`has unknown kind "${String((e as { kind: unknown }).kind)}" (one of ${ELEMENT_KINDS.join(', ')}).`);
  }
}

const throughRadius = (c: Vec, p: Vec | null | undefined): number | null => (p ? len(sub(p, c)) : null);

/** The signed sweep from a0 to a1 the short way, in (-pi, pi]. */
function shortSweep(a0: number, a1: number): number {
  let s = a1 - a0;
  while (s <= -Math.PI) s += 2 * Math.PI;
  while (s > Math.PI) s -= 2 * Math.PI;
  return s;
}

function pointOn(s: Shape | null, t: number, k: Tools): Shape | null {
  if (s === null) return null;
  switch (s.kind) {
    case 'line': {
      const lo = Number.isFinite(s.t0) ? s.t0 : 0;
      return { kind: 'point', p: add(s.p, mul(s.d, Number.isFinite(s.t1) ? lo + (s.t1 - lo) * t : t)) };
    }
    case 'circle': {
      const a = t * 2 * Math.PI;
      return { kind: 'point', p: [s.c[0] + s.r * Math.cos(a), s.c[1] + s.r * Math.sin(a)] };
    }
    case 'arc': {
      const a = s.a0 + s.sweep * t;
      return { kind: 'point', p: [s.c[0] + s.r * Math.cos(a), s.c[1] + s.r * Math.sin(a)] };
    }
    case 'polygon': {
      const n = s.points.length;
      const x = (((t % 1) + 1) % 1) * n;
      const i = Math.floor(x);
      const p = s.points[i % n] as Vec;
      const q = s.points[(i + 1) % n] as Vec;
      return { kind: 'point', p: add(p, mul(sub(q, p), x - i)) };
    }
    default:
      return k.bad(`"on" must name a line, segment, ray, circle, arc or polygon, not a ${s.kind}.`);
  }
}

type Round = { c: Vec; r: number; a0?: number; sweep?: number };

function onLine(l: Extract<Shape, { kind: 'line' }>, t: number): boolean {
  return t >= l.t0 - 1e-9 && t <= l.t1 + 1e-9;
}

function onRound(c: Round, p: Vec): boolean {
  if (c.a0 === undefined || c.sweep === undefined) return true;
  const a = Math.atan2(p[1] - c.c[1], p[0] - c.c[0]);
  let rel = (a - c.a0) * Math.sign(c.sweep || 1);
  rel = ((rel % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return rel <= Math.abs(c.sweep) + 1e-9;
}

/** Intersection points of two shapes, in a fixed order (along the first line, or by angle around the first circle). */
function intersect(a: Shape | null, b: Shape | null, k: Tools): Vec[] {
  if (a === null || b === null) return [];
  const round = (s: Shape): Round | null =>
    s.kind === 'circle' ? { c: s.c, r: s.r } : s.kind === 'arc' ? { c: s.c, r: s.r, a0: s.a0, sweep: s.sweep } : null;
  if (a.kind === 'line' && b.kind === 'line') {
    const den = cross(a.d, b.d);
    if (Math.abs(den) < EPS * len(a.d) * len(b.d)) return [];
    const w = sub(b.p, a.p);
    const t = cross(w, b.d) / den;
    const s = cross(w, a.d) / den;
    return onLine(a, t) && onLine(b, s) ? [add(a.p, mul(a.d, t))] : [];
  }
  const ra = round(a);
  const rb = round(b);
  if (a.kind === 'line' && rb !== null) return lineRound(a, rb);
  if (b.kind === 'line' && ra !== null) return lineRound(b, ra);
  if (ra !== null && rb !== null) {
    const d = sub(rb.c, ra.c);
    const dist = len(d);
    if (dist < EPS || dist > ra.r + rb.r + 1e-9 || dist < Math.abs(ra.r - rb.r) - 1e-9) return [];
    const x = (dist * dist + ra.r * ra.r - rb.r * rb.r) / (2 * dist);
    const h = Math.sqrt(Math.max(0, ra.r * ra.r - x * x));
    const base = add(ra.c, mul(d, x / dist));
    const n: Vec = [-d[1] / dist, d[0] / dist];
    const pts = h < 1e-9 ? [base] : [add(base, mul(n, h)), sub(base, mul(n, h))];
    return pts.filter((p) => onRound(ra, p) && onRound(rb, p));
  }
  return k.bad('"of" must name two lines, segments, rays, circles or arcs.');
}

function lineRound(l: Extract<Shape, { kind: 'line' }>, c: Round): Vec[] {
  const f = sub(l.p, c.c);
  const A = dot(l.d, l.d);
  const B = 2 * dot(f, l.d);
  const C = dot(f, f) - c.r * c.r;
  const disc = B * B - 4 * A * C;
  if (A < EPS || disc < 0) return [];
  const r = Math.sqrt(disc);
  const ts = r < 1e-12 ? [-B / (2 * A)] : [(-B - r) / (2 * A), (-B + r) / (2 * A)];
  return ts
    .filter((t) => onLine(l, t))
    .map((t) => add(l.p, mul(l.d, t)))
    .filter((p) => onRound(c, p));
}

function finiteShape(s: Shape): boolean {
  const ok = (...v: number[]) => v.every(Number.isFinite);
  switch (s.kind) {
    case 'point':
      return ok(...s.p);
    case 'line':
      return ok(...s.p, ...s.d);
    case 'circle':
      return ok(...s.c, s.r);
    case 'arc':
      return ok(...s.c, s.r, s.a0, s.sweep);
    case 'polygon':
      return s.points.every((p) => ok(...p));
    case 'angle':
      return ok(...s.vertex, s.a0, s.sweep);
  }
}
