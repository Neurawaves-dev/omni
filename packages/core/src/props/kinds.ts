import { type Color, mixColor, parseColor } from '../color.ts';
import { didYouMean, OmniError } from '../errors.ts';
import type { ClipShape, GradientStop, Paint, Radii, Spread, Vec2 } from '../frame-state.ts';
import type { Json } from '../json.ts';

/** How a prop's values are checked, interpolated and clamped. */
export type PropKind =
  | { kind: 'number'; min?: number; max?: number }
  | { kind: 'bool' }
  | { kind: 'string'; interpolate?: (a: string, b: string, u: number) => string }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'color' }
  | { kind: 'paint' }
  | { kind: 'numbers' }
  | { kind: 'radius' }
  | { kind: 'clip' }
  | { kind: 'json'; interpolate?: (a: Json, b: Json, u: number) => Json };

export type PropDef = {
  type: PropKind;
  default: Json;
  /** Whether null is a valid value (numbers only; paints and clips always accept null). */
  nullable?: boolean;
  doc?: string;
};

function bad(path: string, message: string): never {
  throw new OmniError('OMNI_CORE_BAD_VALUE', message, { path });
}

const show = (value: unknown): string => (typeof value === 'function' ? 'a function' : JSON.stringify(value));

function finite(value: unknown, path: string, what = 'a finite number'): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) bad(path, `Expected ${what}, got ${show(value)}.`);
  return value;
}

function vec2(value: unknown, path: string): Vec2 {
  if (!Array.isArray(value) || value.length !== 2) bad(path, `Expected [x, y], got ${show(value)}.`);
  return [finite(value[0], `${path}[0]`), finite(value[1], `${path}[1]`)];
}

function colorAt(value: unknown, path: string): Color {
  try {
    return parseColor(value);
  } catch (error) {
    if (error instanceof OmniError) throw new OmniError(error.code, error.message, { path });
    throw error;
  }
}

function stops(value: unknown, path: string): GradientStop[] {
  if (!Array.isArray(value) || value.length < 2) bad(path, 'A gradient needs at least 2 stops.');
  let previous = 0;
  return value.map((stop, i) => {
    const at = `${path}[${i}]`;
    if (stop === null || typeof stop !== 'object') bad(at, `Expected { offset, color }, got ${show(stop)}.`);
    const offset = finite((stop as { offset?: unknown }).offset, `${at}.offset`);
    if (offset < 0 || offset > 1 || offset < previous) bad(`${at}.offset`, 'Stop offsets must rise from 0 to 1.');
    previous = offset;
    return { offset, color: colorAt((stop as { color?: unknown }).color, `${at}.color`) };
  });
}

function spread(value: unknown, path: string): Spread {
  if (value === undefined) return 'pad';
  if (value === 'pad' || value === 'repeat' || value === 'mirror') return value;
  return bad(path, `Expected "pad", "repeat" or "mirror", got ${show(value)}.`);
}

/** Resolve a paint input: a color, or { type: solid | linear | radial | conic, ... }. */
export function normalizePaint(value: unknown, path: string): Paint | null {
  if (value === null) return null;
  if (typeof value === 'string' || Array.isArray(value)) return { type: 'solid', color: colorAt(value, path) };
  if (typeof value !== 'object') bad(path, `Expected a color or a paint object, got ${show(value)}.`);
  const p = value as Record<string, unknown>;
  switch (p.type) {
    case 'solid':
      return { type: 'solid', color: colorAt(p.color, `${path}.color`) };
    case 'linear':
      return {
        type: 'linear',
        from: vec2(p.from, `${path}.from`),
        to: vec2(p.to, `${path}.to`),
        stops: stops(p.stops, `${path}.stops`),
        spread: spread(p.spread, `${path}.spread`),
      };
    case 'radial': {
      const radius = finite(p.radius, `${path}.radius`);
      if (radius < 0) bad(`${path}.radius`, 'A radius must be >= 0.');
      return {
        type: 'radial',
        center: vec2(p.center, `${path}.center`),
        radius,
        stops: stops(p.stops, `${path}.stops`),
        spread: spread(p.spread, `${path}.spread`),
      };
    }
    case 'conic':
      return {
        type: 'conic',
        center: vec2(p.center, `${path}.center`),
        angle: p.angle === undefined ? 0 : finite(p.angle, `${path}.angle`),
        stops: stops(p.stops, `${path}.stops`),
      };
    default:
      return bad(`${path}.type`, `Unknown paint type ${show(p.type)}; use solid, linear, radial or conic.`);
  }
}

function radius(value: unknown, path: string): Radii {
  if (typeof value === 'number') {
    const r = finite(value, path);
    return [r, r, r, r];
  }
  if (Array.isArray(value) && value.length === 4) {
    return [
      finite(value[0], `${path}[0]`),
      finite(value[1], `${path}[1]`),
      finite(value[2], `${path}[2]`),
      finite(value[3], `${path}[3]`),
    ];
  }
  return bad(path, `Expected a radius or [tl, tr, br, bl], got ${show(value)}.`);
}

function clip(value: unknown, path: string): ClipShape | null {
  if (value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value))
    bad(path, `Expected a clip shape or null, got ${show(value)}.`);
  const c = value as Record<string, unknown>;
  const box = () => ({
    x: finite(c.x ?? 0, `${path}.x`),
    y: finite(c.y ?? 0, `${path}.y`),
    width: finite(c.width, `${path}.width`),
    height: finite(c.height, `${path}.height`),
  });
  switch (c.shape) {
    case 'rect':
      return {
        shape: 'rect',
        ...box(),
        radii: c.radius === undefined ? [0, 0, 0, 0] : radius(c.radius, `${path}.radius`),
      };
    case 'ellipse':
      return { shape: 'ellipse', ...box() };
    case 'path': {
      if (typeof c.d !== 'string') bad(`${path}.d`, 'A path clip needs SVG path data in d.');
      const rule = c.fillRule ?? 'nonzero';
      if (rule !== 'nonzero' && rule !== 'evenodd') bad(`${path}.fillRule`, 'Expected "nonzero" or "evenodd".');
      return { shape: 'path', d: c.d, fillRule: rule };
    }
    default:
      return bad(`${path}.shape`, `Unknown clip shape ${show(c.shape)}; use rect, ellipse or path.`);
  }
}

/** Check a value against a prop kind and bring it to its resolved form. Throws OMNI_CORE_BAD_VALUE. */
export function normalizeValue(def: PropDef, value: unknown, path: string): unknown {
  const type = def.type;
  if (value === null && def.nullable === true) return null;
  switch (type.kind) {
    case 'number':
      return finite(value, path);
    case 'bool':
      if (typeof value !== 'boolean') bad(path, `Expected true or false, got ${show(value)}.`);
      return value;
    case 'string':
      if (typeof value !== 'string') bad(path, `Expected a string, got ${show(value)}.`);
      return value;
    case 'enum':
      if (typeof value !== 'string' || !type.values.includes(value)) {
        bad(
          path,
          `Expected one of ${type.values.join(', ')}, got ${show(value)}.${typeof value === 'string' ? didYouMean(value, type.values) : ''}`,
        );
      }
      return value;
    case 'color':
      return colorAt(value, path);
    case 'paint':
      return normalizePaint(value, path);
    case 'numbers':
      if (!Array.isArray(value)) bad(path, `Expected an array of numbers, got ${show(value)}.`);
      return value.map((v, i) => finite(v, `${path}[${i}]`));
    case 'radius':
      return radius(value, path);
    case 'clip':
      return clip(value, path);
    case 'json':
      return value;
  }
}

const lerp = (a: number, b: number, u: number): number => (u === 1 ? b : a + (b - a) * u);
const lerpVec = (a: Vec2, b: Vec2, u: number): Vec2 => [lerp(a[0], b[0], u), lerp(a[1], b[1], u)];

function transparentLike(p: Paint): Paint {
  const fade = (c: Color): Color => [c[0], c[1], c[2], 0];
  if (p.type === 'solid') return { type: 'solid', color: fade(p.color) };
  return { ...p, stops: p.stops.map((s) => ({ offset: s.offset, color: fade(s.color) })) };
}

function mixStops(a: GradientStop[], b: GradientStop[], u: number): GradientStop[] {
  return a.map((s, i) => {
    const t = b[i] as GradientStop;
    return { offset: lerp(s.offset, t.offset, u), color: mixColor(s.color, t.color, u) };
  });
}

/** Interpolate paints. null fades to and from the other paint; mismatched types switch at the end. */
export function mixPaint(a: Paint | null, b: Paint | null, u: number): Paint | null {
  if (u <= 0) return a;
  if (u >= 1) return b;
  if (a === null && b === null) return null;
  const pa = a ?? transparentLike(b as Paint);
  const pb = b ?? transparentLike(a as Paint);
  if (pa.type === 'solid' && pb.type === 'solid') return { type: 'solid', color: mixColor(pa.color, pb.color, u) };
  if (pa.type !== pb.type || pa.type === 'solid' || pb.type === 'solid' || pa.stops.length !== pb.stops.length) {
    return a;
  }
  const s = mixStops(pa.stops, pb.stops, u);
  if (pa.type === 'linear' && pb.type === 'linear') {
    return {
      type: 'linear',
      from: lerpVec(pa.from, pb.from, u),
      to: lerpVec(pa.to, pb.to, u),
      stops: s,
      spread: pa.spread,
    };
  }
  if (pa.type === 'radial' && pb.type === 'radial') {
    return {
      type: 'radial',
      center: lerpVec(pa.center, pb.center, u),
      radius: lerp(pa.radius, pb.radius, u),
      stops: s,
      spread: pa.spread,
    };
  }
  if (pa.type === 'conic' && pb.type === 'conic') {
    return { type: 'conic', center: lerpVec(pa.center, pb.center, u), angle: lerp(pa.angle, pb.angle, u), stops: s };
  }
  return a;
}

function mixClip(a: ClipShape | null, b: ClipShape | null, u: number): ClipShape | null {
  if (u >= 1) return b;
  if (a === null || b === null || a.shape !== b.shape || a.shape === 'path' || b.shape === 'path') return a;
  const box = {
    x: lerp(a.x, b.x, u),
    y: lerp(a.y, b.y, u),
    width: lerp(a.width, b.width, u),
    height: lerp(a.height, b.height, u),
  };
  if (a.shape === 'rect' && b.shape === 'rect') {
    return { shape: 'rect', ...box, radii: a.radii.map((r, i) => lerp(r, b.radii[i] ?? 0, u)) as Radii };
  }
  return { shape: 'ellipse', ...box };
}

/**
 * Interpolate two resolved values of a kind at progress u. u may leave 0..1
 * for springs: numbers extrapolate, colors extrapolate and clamp, and kinds
 * that cannot be blended switch to `b` once u reaches 1.
 */
export function interpolateValue(def: PropDef, a: unknown, b: unknown, u: number): unknown {
  if (u === 0) return a;
  if (a === null || b === null) {
    if (def.type.kind === 'paint') return mixPaint(a as Paint | null, b as Paint | null, u);
    if (def.type.kind === 'clip') return mixClip(a as ClipShape | null, b as ClipShape | null, u);
    return u >= 1 ? b : a;
  }
  switch (def.type.kind) {
    case 'number':
      return lerp(a as number, b as number, u);
    case 'color':
      return mixColor(a as Color, b as Color, u);
    case 'paint':
      return mixPaint(a as Paint, b as Paint, u);
    case 'numbers': {
      const x = a as number[];
      const y = b as number[];
      if (x.length !== y.length) return u >= 1 ? b : a;
      return x.map((v, i) => lerp(v, y[i] ?? 0, u));
    }
    case 'radius':
      return (a as Radii).map((v, i) => lerp(v, (b as Radii)[i] ?? 0, u));
    case 'clip':
      return mixClip(a as ClipShape, b as ClipShape, u);
    case 'string':
      return def.type.interpolate === undefined ? (u >= 1 ? b : a) : def.type.interpolate(a as string, b as string, u);
    case 'json':
      return def.type.interpolate === undefined ? (u >= 1 ? b : a) : def.type.interpolate(a as Json, b as Json, u);
    default:
      return u >= 1 ? b : a;
  }
}

/** Clamp a resolved value into its kind's range (opacity to 0..1, sizes to >= 0, and so on). */
export function finalizeValue(def: PropDef, value: unknown): unknown {
  const type = def.type;
  if (value === null) return null;
  if (type.kind === 'number') {
    let v = value as number;
    if (type.min !== undefined && v < type.min) v = type.min;
    if (type.max !== undefined && v > type.max) v = type.max;
    return v;
  }
  if (type.kind === 'radius') return (value as Radii).map((r) => Math.max(0, r)) as Radii;
  if (type.kind === 'clip') {
    const c = value as ClipShape;
    if (c.shape === 'path') return c;
    const width = Math.max(0, c.width);
    const height = Math.max(0, c.height);
    if (c.shape === 'ellipse') return { ...c, width, height };
    return { ...c, width, height, radii: clampRadii(c.radii, width, height) };
  }
  return value;
}

/** Clamp corner radii to be >= 0 and fit the box, scaling them down together as CSS does. */
export function clampRadii(radii: Readonly<Radii>, width: number, height: number): Radii {
  const r = radii.map((v) => Math.max(0, v)) as Radii;
  const [tl, tr, br, bl] = r;
  const f = Math.min(
    1,
    tl + tr > 0 ? width / (tl + tr) : 1,
    bl + br > 0 ? width / (bl + br) : 1,
    tl + bl > 0 ? height / (tl + bl) : 1,
    tr + br > 0 ? height / (tr + br) : 1,
  );
  return f < 1 ? (r.map((v) => v * f) as Radii) : r;
}

export const NUMBER: PropKind = { kind: 'number' };
export const NON_NEGATIVE: PropKind = { kind: 'number', min: 0 };
export const UNIT: PropKind = { kind: 'number', min: 0, max: 1 };
export const BOOL: PropKind = { kind: 'bool' };
export const STRING: PropKind = { kind: 'string' };

/** Blends two SVG path strings at progress u (0 and 1 give a and b back exactly). */
export type PathInterpolator = (a: string, b: string, u: number) => string;
let pathInterpolator: PathInterpolator | null = null;

/**
 * Install the interpolator for path data (`path.d` keyframes and tweens).
 * @omni/vector installs its morph here; without it a path switches to the next
 * one at the end of the segment. Pass null to remove it.
 */
export function setPathInterpolator(fn: PathInterpolator | null): void {
  pathInterpolator = fn;
}

/** SVG path data: a string whose keyframes blend with the installed path interpolator. */
export const PATH_DATA: PropKind = {
  kind: 'string',
  interpolate: (a, b, u) => (pathInterpolator === null || a === b ? (u >= 1 ? b : a) : pathInterpolator(a, b, u)),
};
export const PAINT: PropKind = { kind: 'paint' };
export const enumOf = (...values: string[]): PropKind => ({ kind: 'enum', values });
