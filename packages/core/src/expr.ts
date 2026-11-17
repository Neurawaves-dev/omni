import type { ExprProp, TimeRef } from './ir/types.ts';
import type { Json } from './json.ts';
import type { Rng } from './rng.ts';

/** Anchor times as seen from the node an expression belongs to, in that node's local timeline. */
export type AnchorView = {
  /** The anchor's start (or end) in local seconds. Throws OMNI_CORE_UNKNOWN_ANCHOR or OMNI_CORE_UNRESOLVED_ANCHOR. */
  time(id: string, edge?: 'start' | 'end'): number;
  /** True when the anchor is declared and has a time. */
  has(id: string): boolean;
  /** Resolve any time reference to local seconds. */
  resolve(ref: TimeRef): number;
};

/** What a TS expression receives. Expressions must be pure functions of this context. */
export type ExprContext = {
  /** The node's local time in seconds. */
  t: number;
  /** Composition time in seconds. */
  time: number;
  /** Composition frame: time * fps. */
  frame: number;
  fps: number;
  /** Composition duration in seconds. */
  duration: number;
  width: number;
  height: number;
  node: { id: string; type: string };
  /** This node's other props, evaluated at the same time. */
  props: Readonly<Record<string, unknown>>;
  /** Another node's prop, evaluated at the same composition time. */
  prop(nodeId: string, name: string): unknown;
  anchors: AnchorView;
  /** rng(seed, nodeId, prop): the same sequence on every evaluation. Use rng.fork(ctx.frame) for per-frame values. */
  rng: Rng;
  /** Theme tokens (a flat record by dotted key, see ThemeTokens): the composition's theme, or what evaluate() was given, else {}. */
  theme: Readonly<Record<string, Json>>;
};

export type ExprFn<T = unknown> = (ctx: ExprContext) => T;

/** An expression prop with its TS function attached. The function is never serialized. */
export type BoundExprProp = ExprProp & { fn: ExprFn };

/** Wrap a TS function as an expression prop. Builders do this for any function prop value. */
export function expr<T>(fn: ExprFn<T>): BoundExprProp {
  return { kind: 'expr', lang: 'ts', src: fn.toString(), fn: fn as ExprFn };
}

export function isExprProp(value: unknown): value is ExprProp {
  return value !== null && typeof value === 'object' && (value as { kind?: unknown }).kind === 'expr';
}

/** The attached function, if any. */
export function exprFunction(prop: ExprProp): ExprFn | undefined {
  const fn = (prop as Partial<BoundExprProp>).fn;
  return typeof fn === 'function' ? fn : undefined;
}
