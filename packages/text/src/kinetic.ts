/**
 * Kinetic text: one `progress` (0 to 1, any animation) drives every unit
 * through a staggered window. Each unit has its own progress, eased, which
 * moves its pose (opacity, offset, scale, rotation) from `from` to `to`.
 * Browser-safe: no Node modules.
 */
import { compileEasing, type Easing, type EasingFn, type Mat2D } from '@omni/core';
import { textError } from './errors.ts';
import { UNIT_KINDS, type UnitKind } from './units.ts';

export type Pose = { opacity: number; x: number; y: number; scale: number; rotation: number };

/** A unit at rest: fully visible, in place. */
export const REST: Readonly<Pose> = Object.freeze({ opacity: 1, x: 0, y: 0, scale: 1, rotation: 0 });

export type UnitOrder = 'forward' | 'reverse' | 'center' | 'edges';

export type KineticSpec = {
  /** Which units move. */
  by: UnitKind;
  /** Pose at unit progress 0. Default: hidden (opacity 0), in place. */
  from: Pose;
  /** Pose at unit progress 1. Default: at rest. */
  to: Pose;
  /** Delay between consecutive units, as a fraction of one unit's duration: 0 all at once, 1 one after another. */
  stagger: number;
  easing: Easing;
  /** Order in reading (logical) order; center and edges go outward and inward. */
  order: UnitOrder;
  /** Pivot for scale and rotation: the unit's center, or the middle of its baseline. */
  origin: 'center' | 'baseline';
  /**
   * "auto": joined scripts (Arabic, ...) reveal graphemes through a mask over
   * the one shaped run, and other units move on their own. "mask": always
   * reveal through the mask (opacity only; offsets, scale and rotation are not used).
   */
  mode: 'auto' | 'mask';
};

export type KineticInput = {
  by: UnitKind;
  from?: Partial<Pose>;
  to?: Partial<Pose>;
  stagger?: number;
  easing?: Easing;
  order?: UnitOrder;
  origin?: 'center' | 'baseline';
  mode?: 'auto' | 'mask';
};

const KEYS = new Set(['by', 'from', 'to', 'stagger', 'easing', 'order', 'origin', 'mode']);
const POSE_KEYS = new Set(['opacity', 'x', 'y', 'scale', 'rotation']);
const ORDERS: readonly UnitOrder[] = ['forward', 'reverse', 'center', 'edges'];

function bad(path: string, message: string): never {
  throw textError('OMNI_TEXT_BAD_STYLE', message, { path });
}

function pose(value: unknown, base: Readonly<Pose>, path: string): Pose {
  if (value === undefined) return { ...base };
  if (value === null || typeof value !== 'object' || Array.isArray(value)) bad(path, 'Expected a pose object.');
  const out: Pose = { ...REST };
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (!POSE_KEYS.has(key)) bad(`${path}.${key}`, `Unknown pose field "${key}"; use opacity, x, y, scale, rotation.`);
    if (typeof v !== 'number' || !Number.isFinite(v))
      bad(`${path}.${key}`, `Expected a finite number, got ${String(v)}.`);
    (out as Record<string, number>)[key] = v;
  }
  return out;
}

/** Check a kinetic spec from a node prop. null means static text. */
export function parseKinetic(value: unknown, path: string): KineticSpec | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || Array.isArray(value)) bad(path, 'Expected a kinetic spec object or null.');
  const v = value as Record<string, unknown>;
  for (const key of Object.keys(v)) if (!KEYS.has(key)) bad(`${path}.${key}`, `Unknown kinetic field "${key}".`);
  if (!UNIT_KINDS.includes(v.by as UnitKind))
    bad(`${path}.by`, `Expected "grapheme", "word" or "line", got ${JSON.stringify(v.by)}.`);
  const stagger = v.stagger ?? 0.25;
  if (typeof stagger !== 'number' || !Number.isFinite(stagger) || stagger < 0)
    bad(`${path}.stagger`, 'Expected a number >= 0.');
  const order = (v.order ?? 'forward') as UnitOrder;
  if (!ORDERS.includes(order)) bad(`${path}.order`, `Expected one of ${ORDERS.join(', ')}.`);
  const origin = v.origin ?? 'center';
  if (origin !== 'center' && origin !== 'baseline') bad(`${path}.origin`, 'Expected "center" or "baseline".');
  const mode = v.mode ?? 'auto';
  if (mode !== 'auto' && mode !== 'mask') bad(`${path}.mode`, 'Expected "auto" or "mask".');
  const easing = (v.easing ?? 'cubic-out') as Easing;
  try {
    compileEasing(easing);
  } catch (cause) {
    throw textError('OMNI_TEXT_BAD_STYLE', `Bad kinetic easing: ${(cause as Error).message}`, {
      path: `${path}.easing`,
      cause,
    });
  }
  return {
    by: v.by as UnitKind,
    from: pose(v.from, { ...REST, opacity: 0 }, `${path}.from`),
    to: pose(v.to, REST, `${path}.to`),
    stagger,
    easing,
    order,
    origin,
    mode,
  };
}

/** Rank of each unit in the stagger: units with equal rank move together. */
export function unitRanks(count: number, order: UnitOrder): number[] {
  const ranks: number[] = [];
  const middle = (count - 1) / 2;
  for (let i = 0; i < count; i++) {
    if (order === 'forward') ranks.push(i);
    else if (order === 'reverse') ranks.push(count - 1 - i);
    else {
      const d = Math.abs(i - middle);
      ranks.push(order === 'center' ? Math.floor(d) : Math.floor(middle - d));
    }
  }
  return ranks;
}

const easings = new Map<string, EasingFn>();

function easingFn(easing: Easing): EasingFn {
  const key = JSON.stringify(easing);
  let fn = easings.get(key);
  if (fn === undefined) {
    fn = compileEasing(easing);
    easings.set(key, fn);
  }
  return fn;
}

/** Progress of each unit (before easing) at overall progress p. */
export function unitProgress(p: number, ranks: readonly number[], stagger: number): number[] {
  const steps = ranks.length === 0 ? 0 : Math.max(...ranks);
  const duration = 1 / (1 + steps * stagger);
  return ranks.map((rank) => {
    const start = rank * stagger * duration;
    const u = (p - start) / duration;
    return Math.min(1, Math.max(0, u));
  });
}

const lerp = (a: number, b: number, u: number): number => (u === 0 ? a : u === 1 ? b : a + (b - a) * u);

/** The pose of every unit at overall progress p. */
export function unitPoses(spec: KineticSpec, count: number, p: number): { progress: number; pose: Pose }[] {
  const ease = easingFn(spec.easing);
  return unitProgress(p, unitRanks(count, spec.order), spec.stagger).map((progress) => {
    const e = ease(progress);
    const { from, to } = spec;
    return {
      progress,
      pose: {
        opacity: Math.min(1, Math.max(0, lerp(from.opacity, to.opacity, e))),
        x: lerp(from.x, to.x, e),
        y: lerp(from.y, to.y, e),
        scale: Math.max(0, lerp(from.scale, to.scale, e)),
        rotation: lerp(from.rotation, to.rotation, e),
      },
    };
  });
}

export const isRest = (p: Pose): boolean =>
  p.opacity === 1 && p.x === 0 && p.y === 0 && p.scale === 1 && p.rotation === 0;

/** The pose as a matrix about pivot (px, py): T(pivot + offset) · R · S · T(-pivot). */
export function poseMatrix(p: Pose, px: number, py: number): Mat2D {
  const rad = (p.rotation * Math.PI) / 180;
  const c = (p.rotation === 0 ? 1 : Math.cos(rad)) * p.scale;
  const s = (p.rotation === 0 ? 0 : Math.sin(rad)) * p.scale;
  return [c, s, -s, c, px + p.x - (c * px - s * py), py + p.y - (s * px + c * py)];
}
