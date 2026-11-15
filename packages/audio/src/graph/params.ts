/**
 * Compiling audio parameters: numbers, or core's keyframes, tweens, springs
 * and drivers with number values. Times resolve through the composition's
 * anchor table, in composition time. TS expressions are refused: they cannot
 * be serialized, so they could not reach an AudioWorklet.
 */
import {
  type AnchorTable,
  compileEasing,
  didYouMean,
  type EasingFn,
  locate,
  makeSpring,
  OmniError,
  resolveTimeRef,
  sortedOrder,
  type TimeRef,
} from '@omni/core';
import { audioError } from '../errors.ts';

/** Samples of a live value stream for a driver param: times ascending, in seconds. */
export type DriverSamples = { times: readonly number[]; values: readonly number[] };

export type ParamContext = {
  table: AnchorTable;
  drivers: Readonly<Record<string, DriverSamples>>;
  issues: OmniError[];
};

/** A compiled parameter: its value at any composition time. `constant` is set when it never changes. */
export type ParamFn = {
  readonly constant: number | undefined;
  at(t: number): number;
};

export type Range = { min: number; max: number };

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function constant(value: number): ParamFn {
  return { constant: value, at: () => value };
}

/** Map anchor times into composition time. Audio uses composition time, so scoped anchors are refused. */
function compositionTime(scope: string | null, time: number): number {
  if (scope !== null) {
    throw audioError('OMNI_AUDIO_BAD_PARAM', `An anchor scoped to node "${scope}" cannot time audio.`, {
      hint: 'Audio times are composition time. Use an anchor without a scope, or a number of seconds.',
    });
  }
  return time;
}

/** Resolve a time reference to composition seconds; problems go to ctx.issues and give NaN. */
export function resolveTime(ref: unknown, ctx: ParamContext, path: string): number {
  try {
    return resolveTimeRef(ref as TimeRef, ctx.table, compositionTime, path);
  } catch (error) {
    const e = error as OmniError;
    ctx.issues.push(
      e.path === undefined
        ? new OmniError(e.code, e.message, {
            path,
            hint: e.hint,
            ...(e.details === undefined ? {} : { details: e.details }),
          })
        : e,
    );
    return Number.NaN;
  }
}

const KINDS = ['keyframes', 'tween', 'spring', 'driver'];

/**
 * Compile a parameter value. Out-of-range constants and keyframe values are
 * reported; animated values (springs and easings can overshoot) are clamped.
 */
export function compileParam(value: unknown, ctx: ParamContext, path: string, range: Range, fallback: number): ParamFn {
  const bad = (message: string, at = path): ParamFn => {
    ctx.issues.push(audioError('OMNI_AUDIO_BAD_PARAM', message, { path: at }));
    return constant(fallback);
  };
  const inRange = (v: unknown, at: string): v is number => {
    if (!finite(v)) {
      ctx.issues.push(
        audioError('OMNI_AUDIO_BAD_PARAM', `must be a finite number, got ${JSON.stringify(v)}.`, { path: at }),
      );
      return false;
    }
    if (v < range.min || v > range.max) {
      ctx.issues.push(
        audioError('OMNI_AUDIO_BAD_PARAM', `must be in [${range.min}, ${range.max}], got ${v}.`, { path: at }),
      );
      return false;
    }
    return true;
  };
  const clamp = (v: number): number => Math.min(range.max, Math.max(range.min, v));
  if (value === undefined) return constant(fallback);
  if (typeof value === 'number') return inRange(value, path) ? constant(value) : constant(fallback);
  if (typeof value === 'function') {
    return bad('A TS expression cannot drive an audio parameter.');
  }
  if (!isObject(value) || typeof value.kind !== 'string') {
    return bad(
      `must be a number or { kind: "keyframes" | "tween" | "spring" | "driver" }, got ${JSON.stringify(value)}.`,
    );
  }
  const easing = (e: unknown, at: string): EasingFn => {
    try {
      return compileEasing(e as never);
    } catch (error) {
      ctx.issues.push(audioError('OMNI_AUDIO_BAD_PARAM', (error as Error).message, { path: at }));
      return (u) => u;
    }
  };
  switch (value.kind) {
    case 'keyframes': {
      const frames = value.frames;
      if (!Array.isArray(frames) || frames.length === 0) return bad('Keyframes need at least one frame.');
      const times: number[] = [];
      const values: number[] = [];
      const easings: EasingFn[] = [];
      let ok = true;
      frames.forEach((frame: unknown, i: number) => {
        const at = `${path}.frames[${i}]`;
        if (!isObject(frame)) {
          ok = false;
          ctx.issues.push(audioError('OMNI_AUDIO_BAD_PARAM', 'A keyframe is { at, value, easing? }.', { path: at }));
          return;
        }
        times.push(resolveTime(frame.at, ctx, `${at}.at`));
        if (!inRange(frame.value, `${at}.value`)) ok = false;
        values.push(finite(frame.value) ? frame.value : fallback);
        easings.push(easing(frame.easing, `${at}.easing`));
      });
      if (!ok || times.some((t) => !Number.isFinite(t))) return constant(fallback);
      const order = sortedOrder(times);
      const ts = order.map((i) => times[i] as number);
      const vs = order.map((i) => values[i] as number);
      const es = order.map((i) => easings[i] as EasingFn);
      if (ts.length === 1) return constant(vs[0] as number);
      return {
        constant: vs.every((v) => v === vs[0]) ? (vs[0] as number) : undefined,
        at: (t) => {
          const { from, to, u } = locate(ts, t);
          const a = vs[from] as number;
          if (from === to) return a;
          return clamp(a + ((vs[to] as number) - a) * (es[to] as EasingFn)(u));
        },
      };
    }
    case 'tween': {
      const okFrom = inRange(value.from, `${path}.from`);
      const okTo = inRange(value.to, `${path}.to`);
      const start = resolveTime(value.start ?? 0, ctx, `${path}.start`);
      const duration = value.duration;
      if (!finite(duration) || duration < 0) return bad('A tween duration must be >= 0.', `${path}.duration`);
      if (!okFrom || !okTo || !Number.isFinite(start)) return constant(fallback);
      const from = value.from as number;
      const to = value.to as number;
      const ease = easing(value.easing, `${path}.easing`);
      if (from === to) return constant(from);
      return {
        constant: undefined,
        at: (t) => {
          if (t <= start) return from;
          if (duration === 0 || t >= start + duration) return to;
          return clamp(from + (to - from) * ease((t - start) / duration));
        },
      };
    }
    case 'spring': {
      const okFrom = inRange(value.from, `${path}.from`);
      const okTo = inRange(value.to, `${path}.to`);
      const start = resolveTime(value.start ?? 0, ctx, `${path}.start`);
      let spring: ReturnType<typeof makeSpring>;
      try {
        spring = makeSpring({
          stiffness: value.stiffness as number,
          damping: value.damping as number,
          mass: value.mass as number,
          ...(value.velocity === undefined ? {} : { velocity: value.velocity as number }),
          ...(value.precision === undefined ? {} : { precision: value.precision as number }),
        });
      } catch (error) {
        return bad((error as Error).message);
      }
      if (!okFrom || !okTo || !Number.isFinite(start)) return constant(fallback);
      const from = value.from as number;
      const to = value.to as number;
      if (from === to) return constant(from);
      const settle = spring.settleTime;
      return {
        constant: undefined,
        at: (t) => {
          const s = t - start;
          if (s <= 0) return from;
          if (s >= settle) return to;
          return clamp(from + (to - from) * spring.progress(s));
        },
      };
    }
    case 'driver': {
      const source = value.source;
      if (typeof source !== 'string' || source.length === 0) return bad('A driver needs a non-empty source name.');
      if (!inRange(value.default, `${path}.default`)) return constant(fallback);
      const fallbackValue = value.default as number;
      const samples = ctx.drivers[source];
      if (samples === undefined || samples.times.length === 0) return constant(fallbackValue);
      const times = samples.times;
      const values = samples.values;
      return {
        constant: undefined,
        at: (t) => {
          if (t < (times[0] as number)) return fallbackValue;
          let lo = 0;
          let hi = times.length - 1;
          while (lo < hi) {
            const mid = (lo + hi + 1) >>> 1;
            if ((times[mid] as number) <= t) lo = mid;
            else hi = mid - 1;
          }
          const v = values[lo];
          return finite(v) ? clamp(v) : fallbackValue;
        },
      };
    }
    case 'expr':
      return bad('A TS expression cannot drive an audio parameter.');
    default:
      return bad(`Unknown automation kind "${value.kind}".${didYouMean(value.kind, KINDS)}`);
  }
}

/** Ranges of the parameters the nodes share. */
export const RANGES = {
  gain: { min: -120, max: 24 },
  pan: { min: -1, max: 1 },
  frequency: { min: 10, max: 24_000 },
  q: { min: 0.025, max: 100 },
  eqGain: { min: -48, max: 48 },
  delayTime: { min: 0, max: 4 },
} as const satisfies Record<string, Range>;
