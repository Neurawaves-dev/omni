import { didYouMean, OmniError } from '../errors.ts';
import type { Easing, EasingName } from '../ir/types.ts';
import { cubicBezier } from './bezier.ts';

export type EasingFn = (u: number) => number;

type Dir = 'in' | 'out' | 'in-out';

const fromIn = (fIn: EasingFn): Record<Dir, EasingFn> => ({
  in: fIn,
  out: (u) => 1 - fIn(1 - u),
  'in-out': (u) => (u < 0.5 ? fIn(2 * u) / 2 : 1 - fIn(2 - 2 * u) / 2),
});

const power =
  (p: number): EasingFn =>
  (u) =>
    u ** p;

function back(overshoot: number): Record<Dir, EasingFn> {
  const c1 = overshoot;
  const c2 = c1 * 1.525;
  const c3 = c1 + 1;
  return {
    in: (u) => c3 * u * u * u - c1 * u * u,
    out: (u) => 1 + c3 * (u - 1) ** 3 + c1 * (u - 1) ** 2,
    'in-out': (u) =>
      u < 0.5
        ? ((2 * u) ** 2 * ((c2 + 1) * 2 * u - c2)) / 2
        : ((2 * u - 2) ** 2 * ((c2 + 1) * (2 * u - 2) + c2) + 2) / 2,
  };
}

function elastic(amplitude: number, period: number | undefined): Record<Dir, EasingFn> {
  const make = (p: number): { a: number; s: number; w: number } => {
    const a = Math.max(1, amplitude);
    const s = amplitude < 1 ? p / 4 : (p / (2 * Math.PI)) * Math.asin(1 / a);
    return { a, s, w: (2 * Math.PI) / p };
  };
  const io = make(period ?? 0.45);
  const single = make(period ?? 0.3);
  return {
    in: (u) => -(single.a * 2 ** (10 * (u - 1)) * Math.sin((u - 1 - single.s) * single.w)),
    out: (u) => single.a * 2 ** (-10 * u) * Math.sin((u - single.s) * single.w) + 1,
    'in-out': (u) => {
      const v = 2 * u - 1;
      return v < 0
        ? -0.5 * io.a * 2 ** (10 * v) * Math.sin((v - io.s) * io.w)
        : io.a * 2 ** (-10 * v) * Math.sin((v - io.s) * io.w) * 0.5 + 1;
    },
  };
}

const bounceOut: EasingFn = (u) => {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (u < 1 / d1) return n1 * u * u;
  if (u < 2 / d1) {
    const v = u - 1.5 / d1;
    return n1 * v * v + 0.75;
  }
  if (u < 2.5 / d1) {
    const v = u - 2.25 / d1;
    return n1 * v * v + 0.9375;
  }
  const v = u - 2.625 / d1;
  return n1 * v * v + 0.984375;
};

const FAMILIES: Record<string, Record<Dir, EasingFn>> = {
  sine: fromIn((u) => 1 - Math.cos((u * Math.PI) / 2)),
  quad: fromIn(power(2)),
  cubic: fromIn(power(3)),
  quart: fromIn(power(4)),
  quint: fromIn(power(5)),
  expo: fromIn((u) => (u <= 0 ? 0 : 2 ** (10 * u - 10))),
  circ: fromIn((u) => 1 - Math.sqrt(Math.max(0, 1 - u * u))),
  back: back(1.70158),
  elastic: elastic(1, undefined),
  bounce: fromIn((u) => 1 - bounceOut(1 - u)),
};

const CSS: Record<string, [number, number, number, number]> = {
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};

/** Every named easing. */
export const EASING_NAMES: readonly EasingName[] = [
  'linear',
  'hold',
  ...(Object.keys(CSS) as EasingName[]),
  ...Object.keys(FAMILIES).flatMap((family) =>
    (['in', 'out', 'in-out'] as const).map((dir) => `${family}-${dir}` as EasingName),
  ),
];

const NON_MONOTONE_FAMILIES = new Set(['back', 'elastic', 'bounce']);

const linear: EasingFn = (u) => u;

function badEasing(easing: unknown, why: string): never {
  throw new OmniError('OMNI_CORE_BAD_EASING', `Invalid easing ${JSON.stringify(easing)}: ${why}`);
}

function splitName(name: string): { family: string; dir: Dir } | undefined {
  const match = /^([a-z]+)-(in|out|in-out)$/.exec(name);
  if (match === null) return undefined;
  return { family: match[1] ?? '', dir: (match[2] ?? 'in') as Dir };
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function rawEasing(easing: Easing | undefined): EasingFn {
  if (easing === undefined || easing === 'linear') return linear;
  if (easing === 'hold') return (u) => (u < 1 ? 0 : 1);
  if (typeof easing === 'string') {
    const css = CSS[easing];
    if (css !== undefined) return cubicBezier(...css);
    const parts = splitName(easing);
    const fn = parts === undefined ? undefined : FAMILIES[parts.family]?.[parts.dir];
    if (fn === undefined) badEasing(easing, `unknown name.${didYouMean(easing, EASING_NAMES)}`);
    return fn;
  }
  if (typeof easing !== 'object' || easing === null) badEasing(easing, 'expected a name or an object');
  switch (easing.name) {
    case 'cubic-bezier': {
      const p = easing.points;
      if (!Array.isArray(p) || p.length !== 4 || !p.every(finite)) badEasing(easing, 'points must be 4 numbers');
      const [x1, y1, x2, y2] = p;
      if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) badEasing(easing, 'x1 and x2 must be in 0..1');
      return cubicBezier(x1, y1, x2, y2);
    }
    case 'steps': {
      const n = easing.count;
      if (!Number.isInteger(n) || n < 1) badEasing(easing, 'count must be a positive integer');
      return easing.position === 'start' ? (u) => Math.ceil(u * n) / n : (u) => Math.floor(u * n) / n;
    }
    case 'back-in':
    case 'back-out':
    case 'back-in-out': {
      if (!finite(easing.overshoot)) badEasing(easing, 'overshoot must be a number');
      const dir = easing.name.slice('back-'.length) as Dir;
      return back(easing.overshoot)[dir];
    }
    case 'elastic-in':
    case 'elastic-out':
    case 'elastic-in-out': {
      const amplitude = easing.amplitude ?? 1;
      const period = easing.period;
      if (!finite(amplitude) || amplitude <= 0) badEasing(easing, 'amplitude must be positive');
      if (period !== undefined && (!finite(period) || period <= 0)) badEasing(easing, 'period must be positive');
      const dir = easing.name.slice('elastic-'.length) as Dir;
      return elastic(amplitude, period)[dir];
    }
    default:
      return badEasing(easing, 'unknown name');
  }
}

/**
 * Compile an easing to a function of progress u. Every easing gives exactly 0 at
 * u <= 0 and exactly 1 at u >= 1. Throws OMNI_CORE_BAD_EASING.
 */
export function compileEasing(easing: Easing | undefined): EasingFn {
  const raw = rawEasing(easing);
  if (raw === linear) return (u) => Math.min(1, Math.max(0, u));
  return (u) => (u <= 0 ? 0 : u >= 1 ? 1 : raw(u));
}

/** Apply an easing to progress u. Prefer compileEasing in loops. */
export function ease(easing: Easing | undefined, u: number): number {
  return compileEasing(easing)(u);
}

/** True for easings that never decrease: everything except back, elastic, bounce and overshooting beziers. */
export function isMonotoneEasing(easing: Easing | undefined): boolean {
  if (easing === undefined || typeof easing === 'string') {
    const parts = easing === undefined ? undefined : splitName(easing);
    return parts === undefined || !NON_MONOTONE_FAMILIES.has(parts.family);
  }
  if (easing.name === 'cubic-bezier') {
    const [, y1, , y2] = easing.points;
    return y1 >= 0 && y1 <= 1 && y2 >= 0 && y2 <= 1;
  }
  return easing.name === 'steps';
}
