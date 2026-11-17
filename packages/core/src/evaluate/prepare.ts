/**
 * prepare(ir): validate a composition and compile it into a plan with every
 * time reference resolved to seconds, every constant and keyframe value
 * resolved to its kind, and every easing and spring compiled. Evaluating a plan
 * at a time is then plain arithmetic plus expression calls.
 */
import { type AnchorTable, anchorTable, resolveTimeRef, type TimelineMap } from '../anchors.ts';
import { didYouMean, OmniError } from '../errors.ts';
import type { Composition, Node, TimeOp, TimeRef } from '../ir/types.ts';
import type { Json } from '../json.ts';
import { normalizeValue, type PropDef } from '../props/kinds.ts';
import { defaultRegistry, type NodeType, type NodeTypeRegistry } from '../registry.ts';
import { type Rng, rngFactory } from '../rng.ts';
import { type CompiledTimeOp, holdOp, loopOp, rampOp, rateOp, remapOp, shiftOp } from '../time/ops.ts';
import { atPath, type CompiledProp, type Compiler, compileProp } from './compile-prop.ts';
import type { PreparedLayout } from './layout-pass.ts';
import { validateStructure } from './validate.ts';

export { atPath, type CompiledProp, compileProp } from './compile-prop.ts';

/** One node's time operations, as a step in the chain from composition time to a node's local time. */
export type Segment = { node: string; ops: readonly CompiledTimeOp[] };

/** A prop's definition with its compiled value (the node's own, or the type default). */
export type PlanProp = { def: PropDef; compiled: CompiledProp };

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
  /** Props the node sets itself. */
  props: Map<string, CompiledProp>;
  /** Every prop of the node's type: its own value or the default. */
  all: Map<string, PlanProp>;
};

export type PrepareOptions = {
  registry?: NodeTypeRegistry;
  /** Theme tokens handed to expressions as ctx.theme. Default: the tokens of the composition's `theme.id`, from the registry's theme resolver (none without one). */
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
  /** A fresh rng(seed, nodeId, prop) stream; the seed hash is computed once per pair. */
  rng(nodeId: string, prop: string): Rng;
  /** The registry's layout pass compiled for this composition, or null when it needs no layout. */
  layout: PreparedLayout | null;
};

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
  const c: Compiler = {
    table: anchorTable(ir),
    allowUnbound: options.allowUnbound === true,
    languages: (lang) => registry.exprLanguage(lang),
  };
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
  // The theme: explicit tokens win; otherwise the registry's resolver reads the composition's theme (its id, or its inline `tokens`).
  const resolveTheme = registry.themeResolver;
  const theme: Readonly<Record<string, Json>> =
    options.theme ??
    (ir.theme !== undefined && resolveTheme !== undefined
      ? attempt(() =>
          ir.theme?.tokens === undefined
            ? resolveTheme(ir.theme?.id ?? '')
            : resolveTheme(ir.theme.id, ir.theme.tokens),
        )
      : undefined) ??
    {};
  const themed = Object.keys(theme).length > 0;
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
      all: new Map(),
    };
    parent?.children.push(planNode);
    nodes.set(id, planNode);
  }
  if (issues.length > 0) return undefined;
  // Every prop of every node, own or default, for one lookup per prop at evaluation time.
  const defaults = new Map<NodeType, Map<string, CompiledProp>>();
  for (const planNode of nodes.values()) {
    let typeDefaults = defaults.get(planNode.type);
    if (typeDefaults === undefined) {
      typeDefaults = new Map();
      for (const [name, def] of Object.entries(planNode.type.props)) {
        typeDefaults.set(name, {
          k: 'const',
          value: normalizeValue(def, def.default, `types.${planNode.type.type}.${name}`),
        });
      }
      const themeDefaults = themed ? planNode.type.def.themeDefaults : undefined;
      for (const [name, value] of Object.entries(
        themeDefaults === undefined ? {} : (attempt(() => themeDefaults(theme)) ?? {}),
      )) {
        const at = `types.${planNode.type.type}.themeDefaults.${name}`;
        const def = planNode.type.props[name];
        if (def === undefined) {
          issues.push(
            new OmniError(
              'OMNI_CORE_UNKNOWN_PROP',
              `Node type "${planNode.type.type}" has no prop "${name}" to theme.`,
              {
                path: at,
              },
            ),
          );
          continue;
        }
        const normalized = attempt(() => normalizeValue(def, value, at));
        if (normalized !== undefined) typeDefaults.set(name, { k: 'const', value: normalized });
      }
      defaults.set(planNode.type, typeDefaults);
    }
    for (const [name, def] of Object.entries(planNode.type.props)) {
      planNode.all.set(name, { def, compiled: planNode.props.get(name) ?? (typeDefaults.get(name) as CompiledProp) });
    }
  }
  if (issues.length > 0) return undefined;
  const fps = ir.fps.num / ir.fps.den;
  const plan: Plan = {
    ir,
    registry,
    anchors: c.table,
    root: nodes.get(ir.root) as PlanNode,
    nodes,
    fps,
    seed: ir.seed,
    duration: ir.durationFrames / fps,
    theme: Object.freeze({ ...theme }),
    rng: rngFactory(ir.seed),
    layout: null,
  };
  const pass = registry.layoutPass;
  if (pass !== undefined) {
    plan.layout = attempt(() => pass.prepare(plan)) ?? null;
    if (issues.length > 0) return undefined;
  }
  return plan;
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
