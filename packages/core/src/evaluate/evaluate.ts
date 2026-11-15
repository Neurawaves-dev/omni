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
import type { BlendMode, Clip, ClipShape, DrawOp, FrameState, LeafOp, ScopeFx } from '../frame-state.ts';
import type { Composition, TimeRef } from '../ir/types.ts';
import type { Json } from '../json.ts';
import { IDENTITY, localMatrix, type Mat2D, multiply } from '../matrix.ts';
import { finalizeValue, interpolateValue, normalizeValue, type PropDef } from '../props/kinds.ts';
import type { EmitContext } from '../registry.ts';
import type { Rng } from '../rng.ts';
import { applyTimeOps } from '../time/ops.ts';
import type { LayoutReader, LayoutSolution } from './layout-pass.ts';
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
  /** The layout pass's solution at time t (with any report it carries), or null when the composition has no layout. */
  layoutAt(t: number, inputs?: FrameInputs): LayoutSolution | null;
};

const TRANSFORM = ['x', 'y', 'rotation', 'scale', 'scaleX', 'scaleY', 'skewX', 'skewY', 'originX', 'originY'] as const;

/** A read-only view of a node's props that evaluates each one on first read. */
function propsView(node: PlanNode, prop: (node: PlanNode, name: string) => unknown): Readonly<Record<string, unknown>> {
  const names = node.all;
  const has = (key: string | symbol): key is string => typeof key === 'string' && names.has(key);
  return new Proxy(Object.create(null) as Record<string, unknown>, {
    get: (_target, key) => (has(key) ? prop(node, key) : undefined),
    has: (_target, key) => has(key),
    ownKeys: () => [...names.keys()],
    getOwnPropertyDescriptor: (_target, key) =>
      has(key) ? { enumerable: true, configurable: true, writable: false, value: prop(node, key) } : undefined,
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false,
  });
}

/** Anchor times in a node's local timeline. Inside nested compositions, inner anchor names work. */
function anchorView(plan: Plan, node: PlanNode, path: string): AnchorView {
  const map = (scope: string | null, time: number): number => mapThrough(node.chain, [], scope, time);
  const anchorId = (id: string): string => scopedId((a) => plan.anchors.declaration(a) !== undefined, node.id, id);
  return {
    time: (id, edge = 'start') => {
      const anchor = requireAnchor(plan.anchors, anchorId(id), path);
      return map(anchor.scope, edge === 'end' ? anchor.end : anchor.start);
    },
    has: (id) => plan.anchors.get(anchorId(id)) !== undefined,
    resolve: (ref: TimeRef) =>
      resolveTimeRef(typeof ref === 'number' ? ref : { ...ref, anchor: anchorId(ref.anchor) }, plan.anchors, map, path),
  };
}

class FrameEval {
  readonly #plan: Plan;
  readonly #t: number;
  readonly #frame: number;
  readonly #drivers: Readonly<Record<string, DriverSamples>>;
  readonly #local = new Map<PlanNode, number>();
  readonly #values = new Map<PlanNode, Map<string, unknown>>();
  /** Values before layout of props the layout pass owns. */
  readonly #authored = new Map<PlanNode, Map<string, unknown>>();
  /** Expression props being evaluated, to detect cycles. */
  readonly #visiting: { node: PlanNode; name: string }[] = [];
  #layout: LayoutSolution | undefined;
  #solving = false;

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

  #owned(node: PlanNode, name: string): boolean {
    return this.#plan.layout?.owns.get(node.id)?.has(name) === true;
  }

  /** The layout pass's solution for this frame, solved on first use. */
  layout(): LayoutSolution {
    if (this.#layout !== undefined) return this.#layout;
    const pass = this.#plan.layout;
    if (pass === null) return { values: new Map() };
    if (this.#solving) {
      throw new OmniError(
        'OMNI_CORE_EXPR_CYCLE',
        'A position or size that layout sets was read while solving layout.',
        {
          hint: 'Layout reads the sizes, raw positions and text of its nodes; none of them may depend, through an expression, on a position or size that layout sets.',
        },
      );
    }
    this.#solving = true;
    try {
      const reader: LayoutReader = {
        t: this.#t,
        frame: this.#frame,
        authored: (node, name) => this.authored(node, name),
        localTime: (node) => this.localTime(node),
        shown: (node) => this.#shown(node),
      };
      this.#layout = pass.solve(reader);
    } finally {
      this.#solving = false;
    }
    return this.#layout;
  }

  #shown(node: PlanNode): boolean {
    for (let n: PlanNode | null = node; n !== null; n = n.parent) {
      const local = this.localTime(n);
      if (n.window !== null && !(local >= n.window[0] && local < n.window[1])) return false;
      if (this.authored(n, 'visible') !== true) return false;
    }
    return true;
  }

  /** A prop's value before layout. Equal to prop() for props the layout pass does not own. */
  authored(node: PlanNode, name: string): unknown {
    if (!this.#owned(node, name)) return this.prop(node, name);
    return this.#read(node, name, this.#authored);
  }

  /** A prop of a node at this frame, resolved and clamped; laid out when the layout pass owns it. */
  prop(node: PlanNode, name: string): unknown {
    if (!this.#owned(node, name)) return this.#read(node, name, this.#values);
    let cache = this.#values.get(node);
    if (cache === undefined) {
      cache = new Map();
      this.#values.set(node, cache);
    }
    if (cache.has(name)) return cache.get(name);
    const entry = node.all.get(name);
    if (entry === undefined) return this.#read(node, name, this.#values);
    const solved = this.layout().values.get(node.id)?.[name];
    const value = solved === undefined ? this.authored(node, name) : finalizeValue(entry.def, solved);
    cache.set(name, value);
    return value;
  }

  #read(node: PlanNode, name: string, store: Map<PlanNode, Map<string, unknown>>): unknown {
    let cache = store.get(node);
    if (cache === undefined) {
      cache = new Map();
      store.set(node, cache);
    }
    const cached = cache.get(name);
    if (cached !== undefined || cache.has(name)) return cached;
    const entry = node.all.get(name);
    if (entry === undefined) {
      throw new OmniError('OMNI_CORE_UNKNOWN_PROP', `Node type "${node.type.type}" has no prop "${name}".`, {
        path: `nodes.${node.id}.props.${name}`,
      });
    }
    const { def, compiled } = entry;
    if (compiled.k !== 'expr') {
      const value = finalizeValue(def, this.#compute(node, name, def, compiled));
      cache.set(name, value);
      return value;
    }
    if (this.#visiting.some((v) => v.node === node && v.name === name)) {
      throw new OmniError('OMNI_CORE_EXPR_CYCLE', `Prop "${name}" of "${node.id}" depends on itself.`, {
        path: `nodes.${node.id}.props.${name}`,
        details: { cycle: [...this.#visiting.map((v) => `${v.node.id}.${v.name}`), `${node.id}.${name}`] },
      });
    }
    this.#visiting.push({ node, name });
    try {
      const value = finalizeValue(def, this.#compute(node, name, def, compiled));
      cache.set(name, value);
      return value;
    } finally {
      this.#visiting.pop();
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
    const fn = c.fn;
    if (fn === undefined) {
      throw new OmniError('OMNI_CORE_EXPR_UNBOUND', 'This TS expression has no function attached.', { path });
    }
    const plan = this.#plan;
    const prop = (target: PlanNode, key: string): unknown => this.prop(target, key);
    let props: Readonly<Record<string, unknown>> | undefined;
    let anchors: AnchorView | undefined;
    let stream: Rng | undefined;
    const ctx: ExprContext = {
      t: local,
      time: this.#t,
      frame: this.#frame,
      fps: plan.fps,
      duration: plan.duration,
      width: plan.ir.width,
      height: plan.ir.height,
      node: { id: node.id, type: node.type.type },
      get props() {
        props ??= propsView(node, prop);
        return props;
      },
      prop: (id, key) => {
        const other = plan.nodes.get(scopedId((n) => plan.nodes.has(n), node.id, id));
        if (other === undefined) throw new OmniError('OMNI_CORE_UNKNOWN_NODE', `No node "${id}".`, { path });
        return prop(other, key);
      },
      get anchors() {
        anchors ??= anchorView(plan, node, path);
        return anchors;
      },
      get rng() {
        stream ??= plan.rng(node.id, name);
        return stream;
      },
      theme: plan.theme,
    };
    let value: unknown;
    try {
      value = fn(ctx);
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

  /**
   * Draw ops for a node and its subtree. `below` is where in `out` the parent's
   * content starts: a node whose scope mode is "below" wraps everything from there.
   */
  visit(node: PlanNode, parentWorld: Readonly<Mat2D>, out: DrawOp[], below: number = out.length): void {
    const local = this.localTime(node);
    if (node.window !== null && !(local >= node.window[0] && local < node.window[1])) return;
    if (this.prop(node, 'visible') !== true) return;
    const opacity = this.prop(node, 'opacity') as number;
    if (opacity <= 0) return;
    const blend = this.prop(node, 'blend') as BlendMode;
    const n = (key: (typeof TRANSFORM)[number]): number => this.prop(node, key) as number;
    const matrix = multiply(
      parentWorld,
      localMatrix({
        x: n('x'),
        y: n('y'),
        rotation: n('rotation'),
        scale: n('scale'),
        scaleX: n('scaleX'),
        scaleY: n('scaleY'),
        skewX: n('skewX'),
        skewY: n('skewY'),
        originX: n('originX'),
        originY: n('originY'),
      }),
    );
    const clipShape =
      node.all.get('clip')?.def.type.kind === 'clip' ? (this.prop(node, 'clip') as ClipShape | null) : null;
    const children = this.#ordered(node.children);
    const scopeDef = node.type.def.scope;
    const assets = this.#plan.ir.assets;
    let props: Readonly<Record<string, unknown>> | undefined;
    const context = (opacityOf: number, blendOf: BlendMode): EmitContext => {
      if (props === undefined) {
        const all: Record<string, unknown> = {};
        for (const key of node.all.keys()) all[key] = this.prop(node, key);
        props = Object.freeze(all);
      }
      return {
        id: node.id,
        type: node.type.type,
        props,
        matrix,
        opacity: opacityOf,
        blend: blendOf,
        asset: (id) => {
          const asset = assets[id];
          if (asset === undefined) {
            throw new OmniError('OMNI_CORE_UNKNOWN_ASSET', `No asset "${id}" in composition.assets.`, {
              path: `nodes.${node.id}`,
            });
          }
          return asset;
        },
      };
    };
    const spec =
      scopeDef === undefined
        ? null
        : scopeDef({ ...context(opacity, blend), width: this.#plan.ir.width, height: this.#plan.ir.height });
    if (spec !== null && spec.mode === 'below') {
      const fx: ScopeFx = { kind: spec.kind, data: spec.data, split: false };
      out.splice(below, 0, { op: 'begin', id: node.id, opacity: 1, blend: 'normal', clip: null, fx });
      out.push({ op: 'end', id: node.id });
      return;
    }
    const fx: ScopeFx | undefined =
      spec === null ? undefined : { kind: spec.kind, data: spec.data, split: spec.mode === 'split' };
    const scoped =
      fx !== undefined || clipShape !== null || (children.length > 0 && (opacity < 1 || blend !== 'normal'));
    if (scoped) {
      const clip: Clip | null = clipShape === null ? null : { ...clipShape, matrix };
      out.push({ op: 'begin', id: node.id, opacity, blend, clip, ...(fx === undefined ? {} : { fx }) });
    }
    const start = out.length;
    const emit = node.type.emit;
    if (emit !== undefined) {
      const result = emit(context(scoped ? 1 : opacity, scoped ? 'normal' : blend));
      if (result !== null) {
        if (Array.isArray(result)) out.push(...(result as LeafOp[]));
        else out.push(result as LeafOp);
      }
    }
    const split = fx?.split === true;
    for (const child of children) {
      if (!split) {
        this.visit(child, matrix, out, start);
        continue;
      }
      // Each child is its own input unit; a "below" child sees only its own (empty) unit, so scopes stay nested.
      out.push({ op: 'begin', id: child.id, opacity: 1, blend: 'normal', clip: null });
      this.visit(child, matrix, out, out.length);
      out.push({ op: 'end', id: child.id });
    }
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
    layoutAt(t, inputs = {}) {
      checkTime(t);
      if (plan.layout === null) return null;
      checkDrivers(inputs);
      return new FrameEval(plan, t, (t * num) / den, inputs).layout();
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
