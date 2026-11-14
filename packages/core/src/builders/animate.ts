import { springFromDuration } from '../anim/spring.ts';
import type {
  AnchorRef,
  ConstProp,
  DriverProp,
  Easing,
  Keyframe,
  KeyframesProp,
  SpringProp,
  TimeRef,
  TweenProp,
} from '../ir/types.ts';
import type { Json } from '../json.ts';

/** A reference to an anchor, for any time field: at('w5'), at('w5', { edge: 'end', offset: 0.1 }). */
export function at(anchor: string, options: { offset?: number; edge?: 'start' | 'end' } = {}): AnchorRef {
  return {
    anchor,
    ...(options.offset === undefined ? {} : { offset: options.offset }),
    ...(options.edge === undefined ? {} : { edge: options.edge }),
  };
}

export type KeyframeInput<T extends Json = Json> =
  | readonly [TimeRef, T]
  | readonly [TimeRef, T, Easing]
  | { at: TimeRef; value: T; easing?: Easing };

/**
 * Keyframes. Each keyframe's easing shapes the segment that arrives at it;
 * the default is linear. Before the first keyframe its value holds, and after
 * the last keyframe the last value holds.
 *
 *     keyframes([[0, 0], [1, 300, 'cubic-out'], [2, 200]])
 */
export function keyframes<T extends Json>(frames: readonly KeyframeInput<T>[]): KeyframesProp {
  return {
    kind: 'keyframes',
    frames: frames.map((frame): Keyframe => {
      if (Array.isArray(frame)) {
        const [time, value, easing] = frame as readonly [TimeRef, T, Easing?];
        return easing === undefined ? { at: time, value } : { at: time, value, easing };
      }
      const f = frame as { at: TimeRef; value: T; easing?: Easing };
      return f.easing === undefined ? { at: f.at, value: f.value } : { at: f.at, value: f.value, easing: f.easing };
    }),
  };
}

/** A tween from `from` to `to`. The default easing is "cubic-in-out". */
export function tween<T extends Json>(
  from: T,
  to: T,
  options: { start?: TimeRef; duration: number; easing?: Easing },
): TweenProp {
  return {
    kind: 'tween',
    from,
    to,
    start: options.start ?? 0,
    duration: options.duration,
    easing: options.easing ?? 'cubic-in-out',
  };
}

export type SpringOptions = { start?: TimeRef; velocity?: number; precision?: number } & (
  | { stiffness?: number; damping?: number; mass?: number; duration?: undefined }
  | { duration: number; bounce?: number }
);

/**
 * A closed-form spring from `from` to `to`. Give physical parameters
 * (default stiffness 170, damping 26, mass 1) or a perceptual duration and
 * bounce, which are converted to stiffness and damping.
 */
export function spring<T extends Json>(from: T, to: T, options: SpringOptions = {}): SpringProp {
  const physical =
    options.duration !== undefined
      ? springFromDuration(options.duration, options.bounce ?? 0)
      : { stiffness: options.stiffness ?? 170, damping: options.damping ?? 26, mass: options.mass ?? 1 };
  return {
    kind: 'spring',
    from,
    to,
    start: options.start ?? 0,
    ...physical,
    ...(options.velocity === undefined ? {} : { velocity: options.velocity }),
    ...(options.precision === undefined ? {} : { precision: options.precision }),
  };
}

/** A prop bound to a live value stream; it holds `fallback` until the first sample. */
export function driver<T extends Json>(source: string, fallback: T): DriverProp {
  return { kind: 'driver', source, default: fallback };
}

/** Wrap a constant that is itself an object with a `kind` key, so it is not read as an animation. */
export function constant(value: Json): ConstProp {
  return { kind: 'const', value };
}
