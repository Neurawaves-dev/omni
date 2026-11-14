/**
 * Time helpers. Each returns new node specs with time operations added; a
 * node's keyframes, tweens, springs and window all live in its local
 * timeline, so they move with these operations.
 */
import { compileEasing } from '../anim/easing.ts';
import { OmniError } from '../errors.ts';
import type { Easing, RampPoint, TimeOp, TimeRef } from '../ir/types.ts';
import { type KeyframeInput, keyframes } from './animate.ts';
import { group, type NodeSpec } from './nodes.ts';

/** Start a node's local timeline later: local = parent - by. */
export function delay(spec: NodeSpec, by: TimeRef): NodeSpec {
  return { ...spec, time: [{ op: 'shift', by }, ...(spec.time ?? [])] };
}

function appendOp(spec: NodeSpec, op: TimeOp): NodeSpec {
  return { ...spec, time: [...(spec.time ?? []), op] };
}

/** Play a node's timeline at a constant rate (2 = twice as fast, -1 = backwards). */
export function speed(spec: NodeSpec, rate: number): NodeSpec {
  return appendOp(spec, { op: 'rate', rate });
}

/** A speed ramp: speed changes linearly between points given in the node's incoming time. */
export function speedRamp(spec: NodeSpec, points: readonly RampPoint[]): NodeSpec {
  return appendOp(spec, { op: 'ramp', points: [...points] });
}

/** Repeat the first `period` seconds, `count` times (forever when omitted), optionally ping-ponging. */
export function loop(
  spec: NodeSpec,
  options: { period: number; count?: number; mode?: 'repeat' | 'pingpong' },
): NodeSpec {
  return appendOp(spec, {
    op: 'loop',
    period: options.period,
    ...(options.mode === undefined ? {} : { mode: options.mode }),
    ...(options.count === undefined ? {} : { count: options.count }),
  });
}

/** Freeze a node's timeline at `at` for `duration` seconds, then continue. */
export function hold(spec: NodeSpec, options: { at: number; duration: number }): NodeSpec {
  return appendOp(spec, { op: 'hold', at: options.at, duration: options.duration });
}

/** Remap time with a curve: keyframes from incoming time to local time (seconds). */
export function remap(spec: NodeSpec, frames: readonly KeyframeInput<number>[]): NodeSpec {
  return appendOp(spec, { op: 'remap', frames: keyframes(frames).frames });
}

export type StaggerOptions = {
  /** Where the wave starts: the first item, the last, the middle, both edges, or an index. Default "start". */
  from?: 'start' | 'end' | 'center' | 'edges' | number;
  /** Delay of the first item in the wave. Default 0. */
  start?: number;
  /** Distribute the delays along an easing instead of evenly. */
  easing?: Easing;
};

/** Delay each node by `each` seconds more than the previous one in the wave. */
export function stagger(specs: readonly NodeSpec[], each: number, options: StaggerOptions = {}): NodeSpec[] {
  const n = specs.length;
  const from = options.from ?? 'start';
  const center = (n - 1) / 2;
  const steps = specs.map((_, i) => {
    if (typeof from === 'number') return Math.abs(i - from);
    if (from === 'end') return n - 1 - i;
    if (from === 'center') return Math.abs(i - center);
    if (from === 'edges') return center - Math.abs(i - center);
    return i;
  });
  const maxStep = Math.max(0, ...steps);
  const shape = options.easing === undefined ? undefined : compileEasing(options.easing);
  return specs.map((spec, i) => {
    const step = steps[i] ?? 0;
    const offset = shape === undefined || maxStep === 0 ? step * each : shape(step / maxStep) * maxStep * each;
    return delay(spec, (options.start ?? 0) + offset);
  });
}

export type SequenceItem = { node: NodeSpec; duration: number } | readonly [NodeSpec, number];

/**
 * Place nodes one after another: each starts when the previous ends (plus
 * `gap`, which may be negative to overlap) and is visible only for its
 * duration. Returns the placed nodes, to use as children of a group.
 */
export function sequence(items: readonly SequenceItem[], options: { start?: number; gap?: number } = {}): NodeSpec[] {
  let cursor = options.start ?? 0;
  const gap = options.gap ?? 0;
  return items.map((item) => {
    const [spec, duration] = Array.isArray(item)
      ? (item as [NodeSpec, number])
      : [(item as { node: NodeSpec }).node, (item as { duration: number }).duration];
    if (!Number.isFinite(duration) || duration < 0) {
      throw new OmniError('OMNI_CORE_BAD_TIME', `A sequence item needs a duration >= 0, got ${duration}.`);
    }
    const startAt = cursor;
    cursor += duration + gap;
    const target = spec.window === undefined ? spec : group({ children: [spec] });
    return { ...delay(target, startAt), window: [0, duration] as [TimeRef, TimeRef] };
  });
}
