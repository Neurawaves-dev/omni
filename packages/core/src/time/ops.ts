import { compileEasing, type EasingFn } from '../anim/easing.ts';
import { locate, sortedOrder } from '../anim/keyframes.ts';
import { OmniError } from '../errors.ts';
import type { Easing, RampPoint } from '../ir/types.ts';

/** A time operation with every time reference already resolved to seconds. */
export type CompiledTimeOp = { op: string; apply(input: number): number };

function finiteOrFail(value: unknown, what: string, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new OmniError('OMNI_CORE_BAD_TIME', `${what} must be a finite number, got ${JSON.stringify(value)}.`, {
      path,
    });
  }
  return value;
}

export function shiftOp(by: number): CompiledTimeOp {
  return { op: 'shift', apply: (x) => x - by };
}

export function rateOp(rate: number, path: string): CompiledTimeOp {
  const r = finiteOrFail(rate, 'A rate', path);
  return { op: 'rate', apply: (x) => x * r };
}

/** local = integral from 0 to x of speed, with speed linear between points and constant outside. */
export function rampOp(points: readonly RampPoint[], path: string): CompiledTimeOp {
  if (!Array.isArray(points) || points.length === 0) {
    throw new OmniError('OMNI_CORE_BAD_TIME', 'A speed ramp needs at least one point.', { path });
  }
  const at = points.map((p, i) => finiteOrFail(p?.at, 'A ramp point time', `${path}.points[${i}]`));
  const speed = points.map((p, i) => finiteOrFail(p?.speed, 'A ramp speed', `${path}.points[${i}]`));
  const order = sortedOrder(at);
  const b = order.map((i) => at[i] ?? 0);
  const s = order.map((i) => speed[i] ?? 0);
  const g: number[] = [0];
  for (let i = 0; i + 1 < b.length; i++) {
    g.push((g[i] ?? 0) + ((b[i + 1] ?? 0) - (b[i] ?? 0)) * (((s[i] ?? 0) + (s[i + 1] ?? 0)) / 2));
  }
  const n = b.length;
  const integral = (x: number): number => {
    const b0 = b[0] ?? 0;
    if (x <= b0) return (s[0] ?? 0) * (x - b0);
    const bn = b[n - 1] ?? 0;
    if (x >= bn) return (g[n - 1] ?? 0) + (s[n - 1] ?? 0) * (x - bn);
    const { from, to, u } = locate(b, x);
    const sx = (s[from] ?? 0) + ((s[to] ?? 0) - (s[from] ?? 0)) * u;
    return (g[from] ?? 0) + (x - (b[from] ?? 0)) * (((s[from] ?? 0) + sx) / 2);
  };
  const g0 = integral(0);
  return { op: 'ramp', apply: (x) => integral(x) - g0 };
}

export function loopOp(
  period: number,
  mode: 'repeat' | 'pingpong',
  count: number | undefined,
  path: string,
): CompiledTimeOp {
  const p = finiteOrFail(period, 'A loop period', path);
  if (p <= 0) throw new OmniError('OMNI_CORE_BAD_TIME', `A loop period must be positive, got ${p}.`, { path });
  if (count !== undefined && (!Number.isInteger(count) || count < 1)) {
    throw new OmniError('OMNI_CORE_BAD_TIME', `A loop count must be a positive integer, got ${count}.`, { path });
  }
  const pingpong = mode === 'pingpong';
  const total = count === undefined ? Number.POSITIVE_INFINITY : count * p;
  const endValue = !pingpong || (count ?? 1) % 2 === 1 ? p : 0;
  return {
    op: 'loop',
    apply: (x) => {
      if (x < 0) return x;
      if (x >= total) return endValue;
      const k = Math.floor(x / p);
      const r = x - k * p;
      return pingpong && k % 2 === 1 ? p - r : r;
    },
  };
}

export function holdOp(at: number, duration: number, path: string): CompiledTimeOp {
  const a = finiteOrFail(at, 'A hold time', path);
  const d = finiteOrFail(duration, 'A hold duration', path);
  if (d < 0) throw new OmniError('OMNI_CORE_BAD_TIME', `A hold duration must be >= 0, got ${d}.`, { path });
  return { op: 'hold', apply: (x) => (x < a ? x : x < a + d ? a : x - d) };
}

/** A time remap curve: keyframes from input time to local time, with easing per segment. */
export function remapOp(
  times: readonly number[],
  values: readonly number[],
  easings: readonly (Easing | undefined)[],
  path: string,
): CompiledTimeOp {
  if (times.length === 0)
    throw new OmniError('OMNI_CORE_BAD_TIME', 'A time remap needs at least one keyframe.', { path });
  const order = sortedOrder(times);
  const t = order.map((i) => times[i] ?? 0);
  const v = order.map((i, k) => finiteOrFail(values[i], 'A remap value', `${path}.frames[${order[k]}]`));
  const e: EasingFn[] = order.map((i) => compileEasing(easings[i]));
  return {
    op: 'remap',
    apply: (x) => {
      const { from, to, u } = locate(t, x);
      if (from === to) return v[from] ?? 0;
      const eased = (e[to] ?? ((w: number) => w))(u);
      return (v[from] ?? 0) + ((v[to] ?? 0) - (v[from] ?? 0)) * eased;
    },
  };
}

/** Apply compiled time operations in order. */
export function applyTimeOps(ops: readonly CompiledTimeOp[], input: number): number {
  let x = input;
  for (const op of ops) x = op.apply(x);
  return x;
}
