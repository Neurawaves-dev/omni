/**
 * prepare(ir): validate a composition and compile it into a plan with every
 * time reference resolved to seconds, every constant and keyframe value
 * resolved to its kind, and every easing and spring compiled. Evaluating a plan
 * at a time is then plain arithmetic plus expression calls.
 */
import { type AnchorTable, anchorTable, resolveTimeRef, type TimelineMap } from '../anchors.ts';
import { compileEasing, type EasingFn } from '../anim/easing.ts';
import { sortedOrder } from '../anim/keyframes.ts';
import { makeSpring, type Spring } from '../anim/spring.ts';
import { didYouMean, OmniError } from '../errors.ts';
import { type ExprFn, exprFunction } from '../expr.ts';
import type { Composition, Node, TimeOp, TimeRef } from '../ir/types.ts';
import type { Json } from '../json.ts';
import { normalizeValue, type PropDef } from '../props/kinds.ts';
import { defaultRegistry, type NodeType, type NodeTypeRegistry } from '../registry.ts';
import { type CompiledTimeOp, holdOp, loopOp, rampOp, rateOp, remapOp, shiftOp } from '../time/ops.ts';
import { validateStructure } from './validate.ts';

export type CompiledProp =
  | { k: 'const'; value: unknown }
  | { k: 'keyframes'; times: number[]; values: unknown[]; easings: EasingFn[] }
  | { k: 'tween'; from: unknown; to: unknown; start: number; duration: number; easing: EasingFn }
  | { k: 'spring'; from: unknown; to: unknown; start: number; spring: Spring }
  | { k: 'expr'; fn: ExprFn | undefined; lang: string; src: string }
  | { k: 'driver'; source: string; fallback: unknown };

/** One node's time operations, as a step in the chain from composition time to a node's local time. */
export type Segment = { node: string; ops: readonly CompiledTimeOp[] };

export type PlanNode = {
  id: string;
  type: NodeType;
  parent: PlanNode | null;
  children: PlanNode[];
  /** Position among its siblings. */
  index: number;
  ops: CompiledTimeOp[];
  /** Segments from the root down to this node, this node included. */
  chain: Segment[];
  /** Visibility window in the node's local timeline (after its time ops), [start, end). */
  window: [number, number] | null;
  props: Map<string, CompiledProp>;
};

export type PrepareOptions = {
  registry?: NodeTypeRegistry;
  /** Theme tokens handed to expressions as ctx.theme (a placeholder until themes land). */
  theme?: Readonly<Record<string, Json>>;
};

export type Plan = {
  ir: Composition;
  registry: NodeTypeRegistry;
  anchors: AnchorTable;
  root: PlanNode;
  nodes: ReadonlyMap<string, PlanNode>;
  fps: number;
  seed: number;
  duration: number;
  theme: Readonly<Record<string, Json>>;
  /** The compiled default of a prop. */
  defaultOf(type: NodeType, name: string): CompiledProp;
};

const ANIMATION_KINDS = ['const', 'keyframes', 'tween', 'spring', 'expr', 'driver'];

/** Re-throw an OmniError that has no path with the given path. */
export function atPath<T>(path: string, fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof OmniError && error.path === undefined) {
      throw new OmniError(error.code, error.message, {
        path,
        hint: error.hint,
        ...(error.details === undefined ? {} : { details: error.details }),
        cause: error.cause,
      });
    }
    throw error;
  }
}

/** Map a time in `scope`'s local timeline (null: composition time) through a chain plus trailing ops. */
export function mapThrough(
  chain: readonly Segment[],
  partial: readonly CompiledTimeOp[],
  scope: string | null,
  time: number,
): number {
  let start = 0;
  if (scope !== null) {
    const index = chain.findIndex((segment) => segment.node === scope);
    if (index < 0) {
      throw new OmniError(
        'OMNI_CORE_ANCHOR_SCOPE',
        `The anchor belongs to the timeline of "${scope}", which does not contain this use.`,
      );
    }
    start = index + 1;
  }
  let x = time;
  for (let i = start; i < chain.length; i++) for (const op of (chain[i] as Segment).ops) x = op.apply(x);
  for (const op of partial) x = op.apply(x);
  return x;
}

function isAnimation(value: unknown): value is { kind: string } & Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof (value as { kind?: unknown }).kind === 'string' &&
    ANIMATION_KINDS.includes((value as { kind: string }).kind)
  );
}

type Compiler = {
  table: AnchorTable;
  allowUnbound: boolean;
};

function finiteAt(value: unknown, path: string, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new OmniError('OMNI_CORE_BAD_VALUE', `${what} must be a finite number, got ${JSON.stringify(value)}.`, {
      path,
    });
  }
  return value;
}

/** Compile one prop value: a constant or an animation object. */
export function compileProp(c: Compiler, def: PropDef, value: unknown, map: TimelineMap, path: string): CompiledProp {
  const time = (ref: unknown, at: string): number => atPath(at, () => resolveTimeRef(ref as TimeRef, c.table, map, at));
  const norm = (v: unknown, at: string): unknown => normalizeValue(def, v, at);
  const easing = (e: unknown, at: string): EasingFn => atPath(at, () => compileEasing(e as never));
  if (!isAnimation(value)) {
    if (def.type.kind !== 'json' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const kind = (value as { kind?: unknown }).kind;
      if (typeof kind === 'string') {
        throw new OmniError(
          'OMNI_CORE_BAD_VALUE',
          `Unknown animation kind "${kind}".${didYouMean(kind, ANIMATION_KINDS)}`,
          { path },
        );
      }
    }
    return { k: 'const', value: norm(value, path) };
  }
  switch (value.kind) {
    case 'const':
      return { k: 'const', value: norm(value.value, `${path}.value`) };
    case 'keyframes': {
      const frames = value.frames;
      if (!Array.isArray(frames) || frames.length === 0) {
        throw new OmniError('OMNI_CORE_BAD_VALUE', 'Keyframes need at least one frame.', { path });
      }
      const times: number[] = [];
      const values: unknown[] = [];
      const easings: EasingFn[] = [];
      frames.forEach((frame: unknown, i: number) => {
        const at = `${path}.frames[${i}]`;
        if (frame === null || typeof frame !== 'object') {
          throw new OmniError('OMNI_CORE_BAD_VALUE', 'A keyframe must be { at, value, easing? }.', { path: at });
        }
        const f = frame as { at?: unknown; value?: unknown; easing?: unknown };
        times.push(time(f.at, `${at}.at`));
        values.push(norm(f.value, `${at}.value`));
        easings.push(easing(f.easing, `${at}.easing`));
      });
      const order = sortedOrder(times);
      return {
        k: 'keyframes',
        times: order.map((i) => times[i] as number),
        values: order.map((i) => values[i]),
        easings: order.map((i) => easings[i] as EasingFn),
      };
    }
    case 'tween': {
      const duration = finiteAt(value.duration, `${path}.duration`, 'A tween duration');
      if (duration < 0)
        throw new OmniError('OMNI_CORE_BAD_VALUE', 'A tween duration must be >= 0.', { path: `${path}.duration` });
      return {
        k: 'tween',
        from: norm(value.from, `${path}.from`),
        to: norm(value.to, `${path}.to`),
        start: time(value.start, `${path}.start`),
        duration,
        easing: easing(value.easing, `${path}.easing`),
      };
    }
    case 'spring': {
      const spring = atPath(path, () =>
        makeSpring({
          stiffness: value.stiffness as number,
          damping: value.damping as number,
          mass: value.mass as number,
          ...(value.velocity === undefined ? {} : { velocity: value.velocity as number }),
          ...(value.precision === undefined ? {} : { precision: value.precision as number }),
        }),
      );
      return {
        k: 'spring',
        from: norm(value.from, `${path}.from`),
        to: norm(value.to, `${path}.to`),
        start: time(value.start, `${path}.start`),
        spring,
      };
    }
    case 'expr': {
      const lang = value.lang;
      const src = value.src;
      if (typeof lang !== 'string' || typeof src !== 'string') {
        throw new OmniError('OMNI_CORE_BAD_VALUE', 'An expression needs string lang and src.', { path });
      }
      if (lang !== 'ts') {
        throw new OmniError('OMNI_CORE_EXPR_LANG', `No expression language "${lang}" is installed.`, { path });
      }
      const fn = exprFunction(value as never);
      if (fn === undefined && !c.allowUnbound) {
        throw new OmniError('OMNI_CORE_EXPR_UNBOUND', 'This TS expression has no function attached.', { path });
      }
      return { k: 'expr', fn, lang, src };
    }
    default: {
      const source = value.source;
      if (typeof source !== 'string' || source.length === 0) {
        throw new OmniError('OMNI_CORE_BAD_VALUE', 'A driver needs a non-empty source name.', { path });
      }
      return { k: 'driver', source, fallback: norm(value.default, `${path}.default`) };
    }
  }
}

function compileOps(c: Compiler, node: Node, parentChain: readonly Segment[], path: string): CompiledTimeOp[] {
  const ops: CompiledTimeOp[] = [];
  (node.time ?? []).forEach((op: TimeOp, i) => {
    const at = `${path}.time[${i}]`;
    const map: TimelineMap = (scope, t) => mapThrough(parentChain, ops, scope, t);
    const ref = (r: unknown, where: string): number =>
      atPath(where, () => resolveTimeRef(r as TimeRef, c.table, map, where));
    switch (op?.op) {
      case 'shift':
        ops.push(shiftOp(ref(op.by, `${at}.by`)));
        break;
      case 'rate':
        ops.push(rateOp(op.rate, at));
        break;
      case 'ramp':
        ops.push(rampOp(op.points, at));
        break;
      case 'loop':
        ops.push(loopOp(op.period, op.mode ?? 'repeat', op.count, at));
        break;
      case 'hold':
        ops.push(holdOp(op.at, op.duration, at));
        break;
      case 'remap': {
        const frames = Array.isArray(op.frames) ? op.frames : [];
        const times = frames.map((f, k) => ref(f?.at, `${at}.frames[${k}].at`));
        const values = frames.map((f) => f?.value as number);
        const easings = frames.map((f) => f?.easing);
        ops.push(atPath(at, () => remapOp(times, values, easings, at)));
        break;
      }
      default:
        throw new OmniError('OMNI_CORE_BAD_TIME', `Unknown time op ${JSON.stringify((op as { op?: unknown })?.op)}.`, {
          path: at,
          hint: 'Use shift, rate, ramp, loop, hold or remap.',
        });
    }
  });
  return ops;
}

/** Compile a composition, collecting every problem. Returns the plan, or undefined when there were problems. */
export function compile(
  ir: Composition,
  options: PrepareOptions & { allowUnbound?: boolean },
  issues: OmniError[],
): Plan | undefined {
  const registry = options.registry ?? defaultRegistry;
  const order = validateStructure(ir, issues);
  if (order === undefined) return undefined;
  const c: Compiler = { table: anchorTable(ir), allowUnbound: options.allowUnbound === true };
  const attempt = <T>(fn: () => T): T | undefined => {
    try {
      return fn();
    } catch (error) {
      if (error instanceof OmniError) {
        issues.push(error);
        return undefined;
      }
      throw error;
    }
  };
  const nodes = new Map<string, PlanNode>();
  for (const id of order) {
    const node = ir.nodes[id] as Node;
    const path = `nodes.${id}`;
    const parent = node.parent === undefined ? null : (nodes.get(node.parent) ?? null);
    const parentChain = parent?.chain ?? [];
    const type = attempt(() => registry.require(node.type, `${path}.type`));
    const ops = attempt(() => compileOps(c, node, parentChain, path)) ?? [];
    const chain = [...parentChain, { node: id, ops }];
    const localMap: TimelineMap = (scope, t) => mapThrough(chain, [], scope, t);
    const window =
      node.window === undefined
        ? null
        : (attempt(() => {
            const w = node.window as unknown;
            if (!Array.isArray(w) || w.length !== 2) {
              throw new OmniError('OMNI_CORE_BAD_TIME', 'A window must be [start, end].', { path: `${path}.window` });
            }
            const at = (k: number): number =>
              atPath(`${path}.window[${k}]`, () =>
                resolveTimeRef(w[k] as TimeRef, c.table, localMap, `${path}.window[${k}]`),
              );
            return [at(0), at(1)] as [number, number];
          }) ?? null);
    const props = new Map<string, CompiledProp>();
    if (type !== undefined) {
      for (const [name, value] of Object.entries(node.props)) {
        const at = `${path}.props.${name}`;
        const def = type.props[name];
        if (def === undefined) {
          issues.push(
            new OmniError(
              'OMNI_CORE_UNKNOWN_PROP',
              `Node type "${type.type}" has no prop "${name}".${didYouMean(name, Object.keys(type.props))}`,
              {
                path: at,
              },
            ),
          );
          continue;
        }
        const compiled = attempt(() => compileProp(c, def, value, localMap, at));
        if (compiled !== undefined) props.set(name, compiled);
      }
    }
    const planNode: PlanNode = {
      id,
      type: type ?? registry.require('group'),
      parent,
      children: [],
      index: parent === null ? 0 : parent.children.length,
      ops,
      chain,
      window,
      props,
    };
    parent?.children.push(planNode);
    nodes.set(id, planNode);
  }
  if (issues.length > 0) return undefined;
  const defaults = new Map<string, CompiledProp>();
  const fps = ir.fps.num / ir.fps.den;
  return {
    ir,
    registry,
    anchors: c.table,
    root: nodes.get(ir.root) as PlanNode,
    nodes,
    fps,
    seed: ir.seed,
    duration: ir.durationFrames / fps,
    theme: Object.freeze({ ...(options.theme ?? {}) }),
    defaultOf(type, name) {
      const key = `${type.type}\u0000${name}`;
      let compiled = defaults.get(key);
      if (compiled === undefined) {
        const def = type.props[name] as PropDef;
        compiled = { k: 'const', value: normalizeValue(def, def.default, `types.${type.type}.${name}`) };
        defaults.set(key, compiled);
      }
      return compiled;
    },
  };
}

/** Throw the problems found while compiling, as one OmniError carrying all of them. */
export function throwIssues(issues: readonly OmniError[]): never {
  const first = issues[0] as OmniError;
  if (issues.length === 1) throw first;
  throw new OmniError(first.code, `${first.message} (and ${issues.length - 1} more problems; see details.issues)`, {
    ...(first.path === undefined ? {} : { path: first.path }),
    hint: first.hint,
    details: { issues: issues.map((issue) => issue.toJSON()) },
  });
}

/** Every problem in a composition, without throwing. TS expressions without functions are allowed. */
export function validateComposition(ir: Composition, options: PrepareOptions = {}): OmniError[] {
  const issues: OmniError[] = [];
  compile(ir, { ...options, allowUnbound: true }, issues);
  return issues;
}
