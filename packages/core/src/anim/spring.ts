import { OmniError } from '../errors.ts';

export type SpringParams = {
  stiffness: number;
  damping: number;
  mass: number;
  /** Initial velocity in progress units per second. */
  velocity?: number;
  /** Settle tolerance in progress units. Default 0.0001. */
  precision?: number;
};

export type Spring = {
  /** Progress at time s after the start: 0 at s = 0, approaching 1. Exact at any s (closed form). */
  progress(s: number): number;
  /** Time after which |progress - 1| stays within precision. Infinity when undamped. */
  settleTime: number;
  regime: 'under' | 'critical' | 'over';
};

export const DEFAULT_SPRING_PRECISION = 1e-4;

function check(name: string, value: unknown, min: number, inclusive: boolean): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || (inclusive ? value < min : value <= min)) {
    throw new OmniError(
      'OMNI_CORE_BAD_VALUE',
      `Spring ${name} must be a number ${inclusive ? '>=' : '>'} ${min}, got ${JSON.stringify(value)}.`,
    );
  }
  return value;
}

/** Smallest s >= lo with bound(s) <= tol, for a bound that decreases after lo. Fixed iteration counts. */
function solveDecreasing(bound: (s: number) => number, lo: number, tol: number): number {
  if (bound(lo) <= tol) return lo;
  let hi = Math.max(lo * 2, lo + 1e-3);
  for (let i = 0; i < 200 && bound(hi) > tol; i++) hi = lo + (hi - lo) * 2;
  let a = lo;
  for (let i = 0; i < 60; i++) {
    const mid = (a + hi) / 2;
    if (bound(mid) > tol) a = mid;
    else hi = mid;
  }
  return hi;
}

/**
 * A closed-form damped spring: m x'' + c x' + k (x - 1) = 0 with x(0) = 0 and
 * x'(0) = velocity. Covers under-, critically and over-damped cases. The settle
 * time comes from an envelope that bounds |x - 1|, so it is computed rather
 * than simulated, and the response stays within precision after it.
 */
export function makeSpring(params: SpringParams): Spring {
  const k = check('stiffness', params.stiffness, 0, false);
  const c = check('damping', params.damping, 0, true);
  const m = check('mass', params.mass, 0, false);
  const v0 = params.velocity ?? 0;
  if (!Number.isFinite(v0)) check('velocity', v0, Number.NEGATIVE_INFINITY, true);
  const tol = check('precision', params.precision ?? DEFAULT_SPRING_PRECISION, 0, false);
  // Solve against a slightly tighter target so rounding in 1 + y never lands just outside precision.
  const target = tol * (1 - 1e-6);
  const w0 = Math.sqrt(k / m);
  const zeta = c / (2 * Math.sqrt(k * m));
  const y0 = -1;

  if (Math.abs(zeta - 1) < 1e-6) {
    const a = y0;
    const b = v0 + w0 * y0;
    const bound = (s: number): number => (Math.abs(a) + Math.abs(b) * s) * Math.exp(-w0 * s);
    const peak = b === 0 ? 0 : Math.max(0, 1 / w0 - Math.abs(a) / Math.abs(b));
    return {
      regime: 'critical',
      progress: (s) => (s <= 0 ? 0 : 1 + (a + b * s) * Math.exp(-w0 * s)),
      settleTime: solveDecreasing(bound, peak, target),
    };
  }
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const a = y0;
    const b = (v0 + zeta * w0 * y0) / wd;
    const decay = zeta * w0;
    const amp = Math.hypot(a, b);
    return {
      regime: 'under',
      progress: (s) => (s <= 0 ? 0 : 1 + Math.exp(-decay * s) * (a * Math.cos(wd * s) + b * Math.sin(wd * s))),
      settleTime: decay === 0 ? Number.POSITIVE_INFINITY : Math.max(0, Math.log(amp / target) / decay),
    };
  }
  const root = Math.sqrt(zeta * zeta - 1);
  const r1 = -w0 * (zeta - root);
  const r2 = -w0 * (zeta + root);
  const c2 = (v0 - r1 * y0) / (r2 - r1);
  const c1 = y0 - c2;
  const bound = (s: number): number => Math.abs(c1) * Math.exp(r1 * s) + Math.abs(c2) * Math.exp(r2 * s);
  return {
    regime: 'over',
    progress: (s) => (s <= 0 ? 0 : 1 + c1 * Math.exp(r1 * s) + c2 * Math.exp(r2 * s)),
    settleTime: solveDecreasing(bound, 0, target),
  };
}

/**
 * Spring parameters from a perceptual duration (seconds) and bounce (-1..1),
 * with mass 1. Bounce 0 is critically damped; higher bounces more.
 */
export function springFromDuration(duration: number, bounce = 0): Pick<SpringParams, 'stiffness' | 'damping' | 'mass'> {
  check('duration', duration, 0, false);
  if (!Number.isFinite(bounce) || bounce <= -1 || bounce >= 1) {
    throw new OmniError('OMNI_CORE_BAD_VALUE', `Spring bounce must be in (-1, 1), got ${bounce}.`);
  }
  const stiffness = ((2 * Math.PI) / duration) ** 2;
  const damping = bounce >= 0 ? (4 * Math.PI * (1 - bounce)) / duration : (4 * Math.PI) / (duration * (1 + bounce));
  return { stiffness, damping, mass: 1 };
}
