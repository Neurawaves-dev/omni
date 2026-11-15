/**
 * SVG path data as cubic Bézier contours: a parser that turns every command
 * (lines, quadratics, smooth curves, arcs) into cubics, a serializer, affine
 * transforms, tight bounds, arc length, and de Casteljau splitting. Pure
 * arithmetic, so the same input gives the same output in Node and browsers.
 */
import { vectorError } from '../errors.ts';

/** One cubic segment: x0, y0, c1x, c1y, c2x, c2y, x1, y1. Lines are cubics with their handles on the line. */
export type Seg = [number, number, number, number, number, number, number, number];

export type Contour = {
  segs: Seg[];
  /** True when the subpath ended with Z. */
  closed: boolean;
};

/** An affine matrix [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f. */
export type Affine = readonly [number, number, number, number, number, number];

const line = (x0: number, y0: number, x1: number, y1: number): Seg => [
  x0,
  y0,
  x0 + (x1 - x0) / 3,
  y0 + (y1 - y0) / 3,
  x0 + ((x1 - x0) * 2) / 3,
  y0 + ((y1 - y0) * 2) / 3,
  x1,
  y1,
];

const quad = (x0: number, y0: number, qx: number, qy: number, x1: number, y1: number): Seg => [
  x0,
  y0,
  x0 + ((qx - x0) * 2) / 3,
  y0 + ((qy - y0) * 2) / 3,
  x1 + ((qx - x1) * 2) / 3,
  y1 + ((qy - y1) * 2) / 3,
  x1,
  y1,
];

/** SVG implementation notes F.6.5 and F.6.6: an elliptical arc as cubics of at most a quarter turn. */
export function arcToCubics(
  x0: number,
  y0: number,
  rxIn: number,
  ryIn: number,
  rotationDeg: number,
  large: boolean,
  sweep: boolean,
  x1: number,
  y1: number,
): Seg[] {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (x0 === x1 && y0 === y1) return [];
  if (rx === 0 || ry === 0) return [line(x0, y0, x1, y1)];
  const phi = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x0 - x1) / 2;
  const dy = (y0 - y1) / 2;
  const xp = cos * dx + sin * dy;
  const yp = -sin * dx + cos * dy;
  const lambda = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }
  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const num = rx2 * ry2 - rx2 * yp * yp - ry2 * xp * xp;
  const den = rx2 * yp * yp + ry2 * xp * xp;
  let k = den === 0 ? 0 : Math.sqrt(Math.max(0, num / den));
  if (large === sweep) k = -k;
  const cxp = (k * rx * yp) / ry;
  const cyp = (-k * ry * xp) / rx;
  const cx = cos * cxp - sin * cyp + (x0 + x1) / 2;
  const cy = sin * cxp + cos * cyp + (y0 + y1) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number): number => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const theta1 = angle(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let delta = angle((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  else if (sweep && delta < 0) delta += 2 * Math.PI;
  const count = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
  const step = delta / count;
  const t = (4 / 3) * Math.tan(step / 4);
  const segs: Seg[] = [];
  let a = theta1;
  let px = x0;
  let py = y0;
  for (let i = 0; i < count; i++) {
    const b = a + step;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const cb = Math.cos(b);
    const sb = Math.sin(b);
    // Points on the unit circle, then scaled, rotated and moved onto the ellipse.
    const map = (ux: number, uy: number): [number, number] => [
      cos * rx * ux - sin * ry * uy + cx,
      sin * rx * ux + cos * ry * uy + cy,
    ];
    const c1 = map(ca - t * sa, sa + t * ca);
    const c2 = map(cb + t * sb, sb - t * cb);
    const end = i === count - 1 ? ([x1, y1] as [number, number]) : map(cb, sb);
    segs.push([px, py, c1[0], c1[1], c2[0], c2[1], end[0], end[1]]);
    px = end[0];
    py = end[1];
    a = b;
  }
  return segs;
}

const COMMANDS = 'MmLlHhVvCcSsQqTtAaZz';
const ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;

function fail(d: string, at: number, what: string): never {
  const excerpt = d.length > 60 ? `${d.slice(Math.max(0, at - 20), at + 20)}` : d;
  throw vectorError('OMNI_VECTOR_BAD_PATH', `Path data ${what} at position ${at} (near "${excerpt}").`, {
    details: { position: at },
  });
}

/** Parse SVG path data into cubic contours. Throws OMNI_VECTOR_BAD_PATH. */
export function parsePath(d: string): Contour[] {
  const contours: Contour[] = [];
  let current: Contour | null = null;
  let i = 0;
  const n = d.length;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  // Reflection state for S and T.
  let lastCubicX = 0;
  let lastCubicY = 0;
  let lastQuadX = 0;
  let lastQuadY = 0;
  let prev = '';

  const skip = (): void => {
    while (i < n) {
      const c = d.charCodeAt(i);
      if (c === 32 || c === 44 || c === 9 || c === 10 || c === 13 || c === 12) i++;
      else break;
    }
  };
  const number = (): number => {
    skip();
    NUMBER.lastIndex = i;
    const m = NUMBER.exec(d);
    if (m === null) fail(d, i, 'expected a number');
    i += m[0].length;
    return Number(m[0]);
  };
  const flag = (): boolean => {
    skip();
    const c = d[i];
    if (c !== '0' && c !== '1') fail(d, i, 'expected an arc flag (0 or 1)');
    i++;
    return c === '1';
  };
  const begin = (x: number, y: number): Contour => {
    const c: Contour = { segs: [], closed: false };
    contours.push(c);
    current = c;
    cx = x;
    cy = y;
    sx = x;
    sy = y;
    return c;
  };
  const ensure = (): Contour => current ?? begin(cx, cy);
  const close = (): void => {
    const c = current as Contour | null;
    if (c === null) return;
    if (cx !== sx || cy !== sy) c.segs.push(line(cx, cy, sx, sy));
    c.closed = true;
    cx = sx;
    cy = sy;
    current = null;
  };

  skip();
  if (i >= n) return contours;
  if (d[i] !== 'M' && d[i] !== 'm') fail(d, i, 'must start with a moveto (M or m)');
  while (true) {
    skip();
    if (i >= n) break;
    const ch = d[i] as string;
    if (COMMANDS.includes(ch)) {
      cmd = ch;
      i++;
      if (ch === 'Z' || ch === 'z') {
        close();
        prev = 'z';
        continue;
      }
    } else if (cmd === '' || cmd === 'Z' || cmd === 'z') {
      fail(d, i, 'has numbers without a command');
    } else if (cmd === 'M') cmd = 'L';
    else if (cmd === 'm') cmd = 'l';
    const rel = cmd === cmd.toLowerCase();
    const lower = cmd.toLowerCase();
    if (!(lower in ARGS)) fail(d, i, `has unknown command "${cmd}"`);
    const ox = rel ? cx : 0;
    const oy = rel ? cy : 0;
    switch (lower) {
      case 'm': {
        const x = number() + ox;
        const y = number() + oy;
        begin(x, y);
        break;
      }
      case 'l': {
        const x = number() + ox;
        const y = number() + oy;
        ensure().segs.push(line(cx, cy, x, y));
        cx = x;
        cy = y;
        break;
      }
      case 'h': {
        const x = number() + ox;
        ensure().segs.push(line(cx, cy, x, cy));
        cx = x;
        break;
      }
      case 'v': {
        const y = number() + oy;
        ensure().segs.push(line(cx, cy, cx, y));
        cy = y;
        break;
      }
      case 'c': {
        const x1 = number() + ox;
        const y1 = number() + oy;
        const x2 = number() + ox;
        const y2 = number() + oy;
        const x = number() + ox;
        const y = number() + oy;
        ensure().segs.push([cx, cy, x1, y1, x2, y2, x, y]);
        lastCubicX = x2;
        lastCubicY = y2;
        cx = x;
        cy = y;
        break;
      }
      case 's': {
        const x2 = number() + ox;
        const y2 = number() + oy;
        const x = number() + ox;
        const y = number() + oy;
        const smooth = prev === 'c' || prev === 's';
        const x1 = smooth ? 2 * cx - lastCubicX : cx;
        const y1 = smooth ? 2 * cy - lastCubicY : cy;
        ensure().segs.push([cx, cy, x1, y1, x2, y2, x, y]);
        lastCubicX = x2;
        lastCubicY = y2;
        cx = x;
        cy = y;
        break;
      }
      case 'q': {
        const qx = number() + ox;
        const qy = number() + oy;
        const x = number() + ox;
        const y = number() + oy;
        ensure().segs.push(quad(cx, cy, qx, qy, x, y));
        lastQuadX = qx;
        lastQuadY = qy;
        cx = x;
        cy = y;
        break;
      }
      case 't': {
        const x = number() + ox;
        const y = number() + oy;
        const smooth = prev === 'q' || prev === 't';
        const qx = smooth ? 2 * cx - lastQuadX : cx;
        const qy = smooth ? 2 * cy - lastQuadY : cy;
        ensure().segs.push(quad(cx, cy, qx, qy, x, y));
        lastQuadX = qx;
        lastQuadY = qy;
        cx = x;
        cy = y;
        break;
      }
      case 'a': {
        const rx = number();
        const ry = number();
        const rot = number();
        const large = flag();
        const sweep = flag();
        const x = number() + ox;
        const y = number() + oy;
        const c = ensure();
        for (const seg of arcToCubics(cx, cy, rx, ry, rot, large, sweep, x, y)) c.segs.push(seg);
        cx = x;
        cy = y;
        break;
      }
    }
    prev = lower;
  }
  return contours.filter((c) => c.segs.length > 0);
}

const fmt = (value: number, scale: number): string => {
  const v = Math.round(value * scale) / scale;
  return Object.is(v, -0) ? '0' : String(v);
};

/** Serialize contours as `M x y C ... Z`, rounding to `decimals` places (default 3). */
export function formatContours(contours: readonly Contour[], decimals = 3): string {
  const scale = 10 ** decimals;
  const parts: string[] = [];
  for (const contour of contours) {
    const first = contour.segs[0];
    if (first === undefined) continue;
    parts.push(`M${fmt(first[0], scale)} ${fmt(first[1], scale)}`);
    for (const s of contour.segs) {
      parts.push(
        `C${fmt(s[2], scale)} ${fmt(s[3], scale)} ${fmt(s[4], scale)} ${fmt(s[5], scale)} ${fmt(s[6], scale)} ${fmt(s[7], scale)}`,
      );
    }
    if (contour.closed) parts.push('Z');
  }
  return parts.join('');
}

/** Apply an affine matrix to every point of the contours. */
export function transformContours(contours: readonly Contour[], m: Affine): Contour[] {
  const [a, b, c, d, e, f] = m;
  return contours.map((contour) => ({
    closed: contour.closed,
    segs: contour.segs.map((s) => {
      const out = new Array<number>(8) as Seg;
      for (let k = 0; k < 8; k += 2) {
        const x = s[k] as number;
        const y = s[k + 1] as number;
        out[k] = a * x + c * y + e;
        out[k + 1] = b * x + d * y + f;
      }
      return out;
    }),
  }));
}

/** The point on a cubic at t. */
export function cubicAt(s: Readonly<Seg>, t: number): [number, number] {
  const u = 1 - t;
  const w0 = u * u * u;
  const w1 = 3 * u * u * t;
  const w2 = 3 * u * t * t;
  const w3 = t * t * t;
  return [w0 * s[0] + w1 * s[2] + w2 * s[4] + w3 * s[6], w0 * s[1] + w1 * s[3] + w2 * s[5] + w3 * s[7]];
}

/** Split a cubic at t with de Casteljau. */
export function splitCubic(s: Readonly<Seg>, t: number): [Seg, Seg] {
  const lerp = (a: number, b: number): number => a + (b - a) * t;
  const p01x = lerp(s[0], s[2]);
  const p01y = lerp(s[1], s[3]);
  const p12x = lerp(s[2], s[4]);
  const p12y = lerp(s[3], s[5]);
  const p23x = lerp(s[4], s[6]);
  const p23y = lerp(s[5], s[7]);
  const p012x = lerp(p01x, p12x);
  const p012y = lerp(p01y, p12y);
  const p123x = lerp(p12x, p23x);
  const p123y = lerp(p12y, p23y);
  const mx = lerp(p012x, p123x);
  const my = lerp(p012y, p123y);
  return [
    [s[0], s[1], p01x, p01y, p012x, p012y, mx, my],
    [mx, my, p123x, p123y, p23x, p23y, s[6], s[7]],
  ];
}

const STEPS = 32;

/** Cumulative chord lengths of a cubic at STEPS + 1 parameter values. */
function lengthTable(s: Readonly<Seg>): Float64Array {
  const table = new Float64Array(STEPS + 1);
  let px = s[0];
  let py = s[1];
  for (let i = 1; i <= STEPS; i++) {
    const [x, y] = cubicAt(s, i / STEPS);
    table[i] = (table[i - 1] as number) + Math.hypot(x - px, y - py);
    px = x;
    py = y;
  }
  return table;
}

/** The arc length of a cubic (a 32-chord polyline: within 1e-4 of the true length for smooth segments). */
export function segLength(s: Readonly<Seg>): number {
  return lengthTable(s)[STEPS] as number;
}

/** The parameter t at which the arc length from the start is `fraction` of the whole segment. */
export function tAtFraction(s: Readonly<Seg>, fraction: number): number {
  const table = lengthTable(s);
  const total = table[STEPS] as number;
  if (total === 0) return fraction;
  const target = fraction * total;
  let i = 1;
  while (i < STEPS && (table[i] as number) < target) i++;
  const lo = table[i - 1] as number;
  const hi = table[i] as number;
  const within = hi === lo ? 0 : (target - lo) / (hi - lo);
  return (i - 1 + within) / STEPS;
}

/** Tight bounds of contours: [minX, minY, maxX, maxY], or null when empty. */
export function contourBounds(contours: readonly Contour[]): [number, number, number, number] | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const add = (x: number, y: number): void => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  // Roots of the derivative of one coordinate of a cubic, in (0, 1).
  const extrema = (p0: number, p1: number, p2: number, p3: number): number[] => {
    const a = -p0 + 3 * p1 - 3 * p2 + p3;
    const b = 2 * (p0 - 2 * p1 + p2);
    const c = p1 - p0;
    const roots: number[] = [];
    if (Math.abs(a) < 1e-12) {
      if (Math.abs(b) > 1e-12) roots.push(-c / b);
    } else {
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const r = Math.sqrt(disc);
        roots.push((-b + r) / (2 * a), (-b - r) / (2 * a));
      }
    }
    return roots.filter((t) => t > 0 && t < 1);
  };
  for (const contour of contours) {
    for (const s of contour.segs) {
      add(s[0], s[1]);
      add(s[6], s[7]);
      for (const t of extrema(s[0], s[2], s[4], s[6])) add(...cubicAt(s, t));
      for (const t of extrema(s[1], s[3], s[5], s[7])) add(...cubicAt(s, t));
    }
  }
  return minX > maxX ? null : [minX, minY, maxX, maxY];
}

/** Points along a contour: `perSeg` samples per segment, ending at the last point. */
export function flattenContour(contour: Readonly<Contour>, perSeg = 16): [number, number][] {
  const out: [number, number][] = [];
  for (const s of contour.segs) {
    for (let i = 0; i < perSeg; i++) out.push(cubicAt(s, i / perSeg));
  }
  const last = contour.segs[contour.segs.length - 1];
  if (last !== undefined) out.push([last[6], last[7]]);
  return out;
}

/** Signed area of a contour (shoelace over a flattened polygon); positive is clockwise on screen. */
export function contourArea(contour: Readonly<Contour>): number {
  const pts = flattenContour(contour, 8);
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i] as [number, number];
    const [x1, y1] = pts[(i + 1) % pts.length] as [number, number];
    sum += x0 * y1 - x1 * y0;
  }
  return sum / 2;
}

/** The contour with its direction reversed. */
export function reverseContour(contour: Readonly<Contour>): Contour {
  return {
    closed: contour.closed,
    segs: contour.segs.map((s): Seg => [s[6], s[7], s[4], s[5], s[2], s[3], s[0], s[1]]).reverse(),
  };
}
