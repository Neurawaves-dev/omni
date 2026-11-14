/**
 * evaluate(ir, t): the FrameState at composition time t. A pure function of
 * the composition, t and the given inputs: no wall clock, no unseeded
 * randomness and no state carried between calls, so any time can be evaluated
 * without evaluating earlier frames.
 */
import { requireAnchor, resolveTimeRef, scopedId } from '../anchors.ts';
import { locate } from '../anim/keyframes.ts';
import { OmniError } from '../errors.ts';
import type { AnchorView, ExprContext } from '../expr.ts';
import type { BlendMode, Clip, ClipShape, DrawOp, FrameState, LeafOp } from '../frame-state.ts';
import type { Composition, TimeRef } from '../ir/types.ts';
import type { Json } from '../json.ts';
import { IDENTITY, localMatrix, type Mat2D, multiply } from '../matrix.ts';
import { finalizeValue, interpolateValue, normalizeValue, type PropDef } from '../props/kinds.ts';
import { rng } from '../rng.ts';
import { applyTimeOps } from '../time/ops.ts';
import {
  type CompiledProp,
  compile,
  mapThrough,
  type Plan,
  type PlanNode,
  type PrepareOptions,
  throwIssues,
} from './prepare.ts';

/** Samples of one driver stream: ascending composition times and their values. */
export type DriverSamples = { times: readonly number[]; values: readonly Json[] };

/** Inputs that may change from frame to frame. */
export type FrameInputs = { drivers?: Readonly<Record<string, DriverSamples>> };

export type EvaluateOptions = PrepareOptions & FrameInputs;

/** A compiled composition, ready to evaluate at any time. Holds no state between calls. */
export type Prepared = {
  plan: Plan;
  /** The FrameState at composition time t (seconds). */
  evaluate(t: number, inputs?: FrameInputs): FrameState;
  /** The FrameState at a frame index: t = frame * fps.den / fps.num. */
  evaluateFrame(frame: number, inputs?: FrameInputs): FrameState;
};

const TRANSFORM = ['x', 'y', 'rotation', 'scale', 'scaleX', 'scaleY', 'skewX', 'skewY', 'originX', 'originY'] as const;

class FrameEval {
  readonly #plan: Plan;
  readonly #t: number;
  readonly #frame: number;
  readonly #drivers: Readonly<Record<string, DriverSamples>>;
  readonly #local = new Map<PlanNode, number>();
  readonly #values = new Map<string, unknown>();
  readonly #visiting = new Set<string>();

  constructor(plan: Plan, t: number, frame: number, inputs: FrameInputs) {
    this.#plan = plan;
    this.#t = t;
    this.#frame = frame;
    this.#drivers = inputs.drivers ?? {};
  }

  /** The node's local time at this frame. */
  localTime(node: PlanNode): number {
    let value = this.#local.get(node);
    if (value === undefined) {
      value = applyTimeOps(node.ops, node.parent === null ? this.#t : this.localTime(node.parent));
      this.#local.set(node, value);
    }
    return value;
  }

  /** A prop of a node at this frame, resolved and clamped. */
  prop(node: PlanNode, name: string): unknown {
    const key = `${node.id}\u0000${name}`;
    if (this.#values.has(key)) return this.#values.get(key);
    const def = node.type.props[name];
    if (def === undefined) {
      throw new OmniError('OMNI_CORE_UNKNOWN_PROP', `Node type "${node.type.type}" has no prop "${name}".`, {
        path: `nodes.${node.id}.props.${name}`,
      });
    }
    if (this.#visiting.has(key)) {
      throw new OmniError('OMNI_CORE_EXPR_CYCLE', `Prop "${name}" of "${node.id}" depends on itself.`, {
        path: `nodes.${node.id}.props.${name}`,
        details: { cycle: [...this.#visiting].map((k) => k.replace('\u0000', '.')) },
      });
    }
    this.#visiting.add(key);
    try {
      const compiled = node.props.get(name) ?? this.#plan.defaultOf(node.type, name);
      const value = finalizeValue(def, this.#compute(node, name, def, compiled));
      this.#values.set(key, value);
      return value;
    } finally {
      this.#visiting.delete(key);
    }
  }

  #compute(node: PlanNode, name: string, def: PropDef, c: CompiledProp): unknown {
    const local = this.localTime(node);
    switch (c.k) {
      case 'const':
        return c.value;
      case 'keyframes': {
        const { from, to, u } = locate(c.times, local);
        if (from === to) return c.values[from];
        return interpolateValue(def, c.values[from], c.values[to], (c.easings[to] as (u: number) => number)(u));
      }
      case 'tween':
        if (local < c.start) return c.from;
        if (local >= c.start + c.duration) return c.to;
        return interpolateValue(def, c.from, c.to, c.easing((local - c.start) / c.duration));
      case 'spring': {
        const s = local - c.start;
        if (s <= 0) return c.from;
        if (s >= c.spring.settleTime) return c.to;
        return interpolateValue(def, c.from, c.to, c.spring.progress(s));
      }
      case 'driver':
        return this.#driver(node, name, def, c.source, c.fallback);
      case 'expr':
        return this.#expr(node, name, def, c, local);
    }
  }

  #driver(node: PlanNode, name: string, def: PropDef, source: string, fallback: unknown): unknown {
    const samples = this.#drivers[source];
    if (samples === undefined || samples.times.length === 0) return fallback;
    const { from } = locate(samples.times, this.#t);
    if (this.#t < (samples.times[0] as number)) return fallback;
    return normalizeValue(def, samples.values[from], `nodes.${node.id}.props.${name}`);
  }

  #expr(node: PlanNode, name: string, def: PropDef, c: Extract<CompiledProp, { k: 'expr' }>, local: number): unknown {
    const path = `nodes.${node.id}.props.${name}`;
    if (c.fn === undefined) {
      throw new OmniError('OMNI_CORE_EXPR_UNBOUND', 'This TS expression has no function attached.', { path });
    }
    const plan = this.#plan;
    const props: Record<string, unknown> = {};
    for (const key of Object.keys(node.type.props)) {
      Object.defineProperty(props, key, { enumerable: true, get: () => this.prop(node, key) });
    }
    const map = (scope: string | null, time: number): number => mapThrough(node.chain, [], scope, time);
    const anchorId = (id: string): string => scopedId((a) => plan.anchors.declaration(a) !== undefined, node.id, id);
    const anchors: AnchorView = {
      time: (id, edge = 'start') => {
        const anchor = requireAnchor(plan.anchors, anchorId(id), path);
        return map(anchor.scope, edge === 'end' ? anchor.end : anchor.start);
      },
      has: (id) => plan.anchors.get(anchorId(id)) !== undefined,
      resolve: (ref: TimeRef) =>
        resolveTimeRef(
          typeof ref === 'number' ? ref : { ...ref, anchor: anchorId(ref.anchor) },
          plan.anchors,
          map,
          path,
        ),
    };
    const ctx: ExprContext = {
      t: local,
      time: this.#t,
      frame: this.#frame,
      fps: plan.fps,
      duration: plan.duration,
      width: plan.ir.width,
      height: plan.ir.height,
      node: { id: node.id, type: node.type.type },
      props: Object.freeze(props),
      prop: (id, prop) => {
        const other = plan.nodes.get(scopedId((n) => plan.nodes.has(n), node.id, id));
        if (other === undefined) throw new OmniError('OMNI_CORE_UNKNOWN_NODE', `No node "${id}".`, { path });
        return this.prop(other, prop);
      },
      anchors,
      rng: rng(plan.seed, node.id, name),
      theme: plan.theme,
    };
    let value: unknown;
    try {
      value = c.fn(ctx);
    } catch (error) {
      if (error instanceof OmniError) throw error;
      throw new OmniError(
        'OMNI_CORE_EXPR_THROW',
        `The expression threw: ${(error as Error)?.message ?? String(error)}`,
        {
          path,
          cause: error,
        },
      );
    }
    return normalizeValue(def, value, path);
  }

  /** Draw ops for a node and its subtree. */
  visit(node: PlanNode, parentWorld: Readonly<Mat2D>, out: DrawOp[]): void {
    const local = this.localTime(node);
    if (node.window !== null && !(local >= node.window[0] && local < node.window[1])) return;
    if (this.prop(node, 'visible') !== true) return;
    const opacity = this.prop(node, 'opacity') as number;
    if (opacity <= 0) return;
    const blend = this.prop(node, 'blend') as BlendMode;
    const t = Object.fromEntries(TRANSFORM.map((key) => [key, this.prop(node, key) as number]));
    const matrix = multiply(parentWorld, localMatrix(t as Record<(typeof TRANSFORM)[number], number>));
    const clipShape = node.type.props.clip?.type.kind === 'clip' ? (this.prop(node, 'clip') as ClipShape | null) : null;
    const children = this.#ordered(node.children);
    const scoped = clipShape !== null || (children.length > 0 && (opacity < 1 || blend !== 'normal'));
    if (scoped) {
      const clip: Clip | null = clipShape === null ? null : { ...clipShape, matrix };
      out.push({ op: 'begin', id: node.id, opacity, blend, clip });
    }
    const emit = node.type.emit;
    if (emit !== undefined) {
      const props: Record<string, unknown> = {};
      for (const key of Object.keys(node.type.props)) props[key] = this.prop(node, key);
      const assets = this.#plan.ir.assets;
      const result = emit({
        id: node.id,
        type: node.type.type,
        props: Object.freeze(props),
        matrix,
        opacity: scoped ? 1 : opacity,
        blend: scoped ? 'normal' : blend,
        asset: (id) => {
          const asset = assets[id];
          if (asset === undefined) {
            throw new OmniError('OMNI_CORE_UNKNOWN_ASSET', `No asset "${id}" in composition.assets.`, {
              path: `nodes.${node.id}`,
            });
          }
          return asset;
        },
      });
      if (result !== null) {
        if (Array.isArray(result)) out.push(...(result as LeafOp[]));
        else out.push(result as LeafOp);
      }
    }
    for (const child of children) this.visit(child, matrix, out);
    if (scoped) out.push({ op: 'end', id: node.id });
  }

  #ordered(children: readonly PlanNode[]): readonly PlanNode[] {
    if (children.length < 2) return children;
    const keyed = children.map((child) => ({ child, z: this.prop(child, 'zIndex') as number }));
    if (keyed.every((k) => k.z === 0)) return children;
    return keyed.sort((a, b) => a.z - b.z || a.child.index - b.child.index).map((k) => k.child);
  }
}

function checkTime(t: number): void {
  if (typeof t !== 'number' || !Number.isFinite(t)) {
    throw new OmniError('OMNI_CORE_BAD_TIME', `Evaluation time must be a finite number of seconds, got ${String(t)}.`);
  }
}

function checkDrivers(inputs: FrameInputs): void {
  for (const [source, samples] of Object.entries(inputs.drivers ?? {})) {
    const { times, values } = samples;
    const ok =
      times.length === values.length &&
      times.every((x, i) => Number.isFinite(x) && (i === 0 || x >= (times[i - 1] as number)));
    if (!ok) {
      throw new OmniError('OMNI_CORE_BAD_TIME', `Driver "${source}" needs ascending finite times, one per value.`, {
        path: `drivers.${source}`,
      });
    }
  }
}

function frameState(plan: Plan, t: number, frame: number, inputs: FrameInputs): FrameState {
  checkDrivers(inputs);
  const ops: DrawOp[] = [];
  new FrameEval(plan, t, frame, inputs).visit(plan.root, IDENTITY, ops);
  return { t, frame, width: plan.ir.width, height: plan.ir.height, ops };
}

/** Validate and compile a composition once, to evaluate it at many times. */
export function prepare(ir: Composition, options: PrepareOptions = {}): Prepared {
  const issues: OmniError[] = [];
  const plan = compile(ir, options, issues);
  if (plan === undefined) throwIssues(issues);
  const { num, den } = ir.fps;
  return {
    plan,
    evaluate(t, inputs = {}) {
      checkTime(t);
      return frameState(plan, t, (t * num) / den, inputs);
    },
    evaluateFrame(frame, inputs = {}) {
      checkTime(frame);
      return frameState(plan, (frame * den) / num, frame, inputs);
    },
  };
}

/** The FrameState of a composition at time t (seconds). */
export function evaluate(ir: Composition, t: number, options: EvaluateOptions = {}): FrameState {
  return prepare(ir, options).evaluate(t, options);
}

/** The FrameState of a composition at a frame index. */
export function evaluateFrame(ir: Composition, frame: number, options: EvaluateOptions = {}): FrameState {
  return prepare(ir, options).evaluateFrame(frame, options);
}
