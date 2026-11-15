/**
 * Nodes and child items. A node is { type, id?, children?, window?, time?,
 * layout?, meta?, ...props }; its props are checked against the type's prop
 * definitions in the registry, so types registered later work without code
 * here. Child items can also be { stagger }, { sequence } or { nest }, which
 * call the TS helpers of the same names.
 */
import {
  type Composition,
  type Easing,
  isOmniError,
  type KeyframeInput,
  keyframes,
  type NodeSpec,
  type NodeTypeRegistry,
  nest,
  node,
  type SequenceItem,
  sequence,
  stagger,
  type TimeOp,
  type TimeRef,
} from '@omni/core';
import { at, checkKeys, didYouMean, isObject, show } from './issues.ts';
import { type BuilderContext, nodeBuilder } from './kit.ts';
import { checkEasing, convertFrames, convertProp, convertTime, type PropContext } from './props.ts';

/** Keys every node has besides its props, as in the TS builders. */
export const STRUCTURAL_KEYS = ['type', 'id', 'children', 'window', 'time', 'layout', 'meta'] as const;
export const TIME_OPS = ['shift', 'rate', 'ramp', 'loop', 'hold', 'remap'];
const ID = /^[A-Za-z0-9_][A-Za-z0-9_.:-]*$/;
const NEST_KEYS = ['nest', 'id', 'start', 'rate', 'time', 'window', 'clip', 'x', 'y', 'scale', 'rotation', 'opacity'];

export type TreeState = {
  ctx: PropContext;
  registry: NodeTypeRegistry;
  builderContext: BuilderContext;
  convertNested(raw: unknown, path: string): { ir: Composition; paths: Map<string, string> } | undefined;
};

type Walk = TreeState & {
  specPaths: WeakMap<NodeSpec, string>;
  nestedPaths: WeakMap<NodeSpec, Map<string, string>>;
  ids: Map<string, string>;
  /** Ids of nodes left out because they could not be built; problems that only name them are not reported. */
  dropped: Set<string>;
  ok: boolean;
};

function fail(w: Walk, raw?: Record<string, unknown>): undefined {
  w.ok = false;
  if (typeof raw?.id === 'string') w.dropped.add(raw.id);
  return undefined;
}

export function convertTimeOps(ctx: PropContext, value: unknown, path: string): TimeOp[] | undefined {
  if (!Array.isArray(value)) {
    ctx.issues.add('OMNI_SCENE_BAD_TIME', `time must be a list of time ops, got ${show(value)}.`, path);
    return undefined;
  }
  const ops: TimeOp[] = [];
  let ok = true;
  value.forEach((op, i) => {
    const p = at(path, i);
    if (!isObject(op) || typeof op.op !== 'string' || !TIME_OPS.includes(op.op)) {
      const name = isObject(op) ? String(op.op) : '';
      ctx.issues.add(
        'OMNI_SCENE_BAD_TIME',
        `A time op is { "op": "shift" | "rate" | "ramp" | "loop" | "hold" | "remap", ... }, got ${show(op)}.${didYouMean(name, TIME_OPS)}`,
        p,
      );
      ok = false;
      return;
    }
    if (op.op === 'shift') {
      checkKeys(ctx.issues, op, ['op', 'by'], p, 'A shift', 'OMNI_SCENE_BAD_TIME');
      const by = convertTime(ctx, op.by, at(p, 'by'));
      if (by === undefined) ok = false;
      else ops.push({ op: 'shift', by });
    } else if (op.op === 'remap') {
      checkKeys(ctx.issues, op, ['op', 'frames'], p, 'A remap', 'OMNI_SCENE_BAD_TIME');
      const frames = convertFrames(ctx, null, op.frames, at(p, 'frames'));
      if (frames === undefined) ok = false;
      else ops.push({ op: 'remap', frames: keyframes(frames as KeyframeInput<number>[]).frames });
    } else {
      const keys: Record<string, string[]> = {
        rate: ['op', 'rate'],
        ramp: ['op', 'points'],
        loop: ['op', 'period', 'mode', 'count'],
        hold: ['op', 'at', 'duration'],
      };
      checkKeys(ctx.issues, op, keys[op.op] as string[], p, `A ${op.op}`, 'OMNI_SCENE_BAD_TIME');
      ops.push(op as TimeOp);
    }
  });
  return ok ? ops : undefined;
}

function convertWindow(ctx: PropContext, value: unknown, path: string): [TimeRef, TimeRef] | undefined {
  if (!Array.isArray(value) || value.length !== 2) {
    ctx.issues.add('OMNI_SCENE_BAD_TIME', `window must be [start, end], got ${show(value)}.`, path);
    return undefined;
  }
  const a = convertTime(ctx, value[0], at(path, 0));
  const b = convertTime(ctx, value[1], at(path, 1));
  return a === undefined || b === undefined ? undefined : [a, b];
}

function claimId(w: Walk, id: unknown, path: string): string | undefined {
  if (typeof id !== 'string' || !ID.test(id)) {
    w.ctx.issues.add(
      'OMNI_SCENE_BAD_ID',
      `Node id ${show(id)} is not allowed: use letters, digits, "_", "-", "." and ":" ("/" is reserved).`,
      path,
    );
    return fail(w);
  }
  const first = w.ids.get(id);
  if (first !== undefined) {
    w.ctx.issues.add(
      'OMNI_SCENE_DUPLICATE_ID',
      `Two nodes have id "${id}"; the first is at ${first || '(scene)'}.`,
      path,
    );
    return fail(w);
  }
  w.ids.set(id, path);
  return id;
}

/** The builder's error path (nodes.<id>.props.style) as a JSON path under the node. */
function builderPath(error: unknown, nodePath: string, id: string): string {
  const p = isOmniError(error) ? error.path : undefined;
  if (p === undefined) return nodePath;
  for (const prefix of [`nodes.${id}.props`, `nodes.${id}`]) {
    if (p.startsWith(prefix)) return `${nodePath}${p.slice(prefix.length)}`;
  }
  return nodePath;
}

function convertNode(w: Walk, raw: Record<string, unknown>, path: string): NodeSpec | undefined {
  const { ctx, registry } = w;
  const type = raw.type;
  if (typeof type !== 'string') {
    ctx.issues.add(
      'OMNI_SCENE_BAD_FIELD',
      `type must be a node type name such as "rect", got ${show(type)}.`,
      at(path, 'type'),
    );
    return fail(w, raw);
  }
  const nodeType = registry.get(type);
  const children = raw.children === undefined ? [] : convertChildren(w, raw.children, at(path, 'children'));
  if (nodeType === undefined) {
    ctx.issues.add(
      'OMNI_SCENE_UNKNOWN_TYPE',
      `No node type "${type}" is registered.${didYouMean(type, registry.types())}`,
      at(path, 'type'),
      {
        details: { types: registry.types() },
      },
    );
    return fail(w, raw);
  }
  const builder = nodeBuilder(type);
  const extra = builder?.keys ?? [];
  const input: Record<string, unknown> = { children };
  let ok = true;
  for (const [key, value] of Object.entries(raw)) {
    const p = at(path, key);
    switch (key) {
      case 'type':
      case 'children':
        continue;
      case 'id': {
        const id = claimId(w, value, p);
        if (id === undefined) ok = false;
        else input.id = id;
        continue;
      }
      case 'window': {
        const win = convertWindow(ctx, value, p);
        if (win === undefined) ok = false;
        else input.window = win;
        continue;
      }
      case 'time': {
        const ops = convertTimeOps(ctx, value, p);
        if (ops === undefined) ok = false;
        else input.time = ops;
        continue;
      }
      case 'layout':
      case 'meta':
        if (!isObject(value)) {
          ctx.issues.add('OMNI_SCENE_BAD_FIELD', `${key} must be an object, got ${show(value)}.`, p);
          ok = false;
        } else input[key] = value;
        continue;
    }
    const def = nodeType.props[key];
    if (def !== undefined) {
      const prop = convertProp(ctx, def, value, p);
      if (prop === undefined) ok = false;
      else input[key] = prop;
    } else if (extra.includes(key)) {
      input[key] = value;
    } else {
      const names = [...Object.keys(nodeType.props), ...STRUCTURAL_KEYS, ...extra];
      ctx.issues.add(
        'OMNI_SCENE_UNKNOWN_PROP',
        `Node type "${type}" has no prop "${key}".${didYouMean(key, names)}`,
        p,
        {
          details: { props: Object.keys(nodeType.props).sort() },
        },
      );
      ok = false;
    }
  }
  // Build the node from what converted, so the rest of the scene is still checked.
  if (!ok) w.ok = false;
  let spec: NodeSpec;
  try {
    spec = builder === undefined ? node(type, input as never) : builder.build(input, w.builderContext);
  } catch (error) {
    if (isOmniError(error))
      ctx.issues.foreign(error, builderPath(error, path, (input.id as string | undefined) ?? type));
    else
      ctx.issues.add(
        'OMNI_SCENE_INVALID',
        `The ${type} builder failed: ${(error as Error)?.message ?? String(error)}`,
        path,
      );
    return fail(w, raw);
  }
  w.specPaths.set(spec, path);
  return spec;
}

function convertStagger(w: Walk, raw: Record<string, unknown>, path: string): NodeSpec[] {
  const { ctx } = w;
  checkKeys(ctx.issues, raw, ['stagger', 'from', 'start', 'easing', 'children'], path, 'A stagger');
  const specs = convertChildren(w, raw.children, at(path, 'children'));
  let ok = true;
  if (typeof raw.stagger !== 'number' || !Number.isFinite(raw.stagger)) {
    ctx.issues.add(
      'OMNI_SCENE_BAD_FIELD',
      `stagger is the delay between items in seconds, got ${show(raw.stagger)}.`,
      at(path, 'stagger'),
    );
    ok = false;
  }
  const from = raw.from;
  if (from !== undefined && !['start', 'end', 'center', 'edges'].includes(from as string) && typeof from !== 'number') {
    ctx.issues.add(
      'OMNI_SCENE_BAD_FIELD',
      `from is "start", "end", "center", "edges" or an index, got ${show(from)}.`,
      at(path, 'from'),
    );
    ok = false;
  }
  if (raw.start !== undefined && (typeof raw.start !== 'number' || !Number.isFinite(raw.start))) {
    ctx.issues.add('OMNI_SCENE_BAD_FIELD', `start must be seconds, got ${show(raw.start)}.`, at(path, 'start'));
    ok = false;
  }
  if (raw.easing !== undefined && !checkEasing(ctx, raw.easing, at(path, 'easing'))) ok = false;
  if (!ok) {
    fail(w);
    return specs;
  }
  const out = stagger(specs, raw.stagger as number, {
    ...(from === undefined ? {} : { from: from as 'start' }),
    ...(raw.start === undefined ? {} : { start: raw.start as number }),
    ...(raw.easing === undefined ? {} : { easing: raw.easing as Easing }),
  });
  out.forEach((spec, i) => {
    w.specPaths.set(spec, w.specPaths.get(specs[i] as NodeSpec) ?? path);
    const nested = w.nestedPaths.get(specs[i] as NodeSpec);
    if (nested !== undefined) w.nestedPaths.set(spec, nested);
  });
  return out;
}

function convertSequence(w: Walk, raw: Record<string, unknown>, path: string): NodeSpec[] {
  const { ctx } = w;
  checkKeys(ctx.issues, raw, ['sequence', 'start', 'gap'], path, 'A sequence');
  if (!Array.isArray(raw.sequence)) {
    ctx.issues.add(
      'OMNI_SCENE_BAD_FIELD',
      'sequence is a list of { "node": {...}, "duration": 2 }.',
      at(path, 'sequence'),
    );
    fail(w);
    return [];
  }
  const items: SequenceItem[] = [];
  const itemPaths: string[] = [];
  let ok = true;
  raw.sequence.forEach((item, i) => {
    const p = at(at(path, 'sequence'), i);
    let nodeRaw: unknown;
    let duration: unknown;
    let nodePath: string;
    if (Array.isArray(item) && item.length === 2) {
      [nodeRaw, duration] = item;
      nodePath = at(p, 0);
    } else if (isObject(item)) {
      checkKeys(ctx.issues, item, ['node', 'duration'], p, 'A sequence item');
      nodeRaw = item.node;
      duration = item.duration;
      nodePath = at(p, 'node');
    } else {
      ctx.issues.add('OMNI_SCENE_BAD_FIELD', 'A sequence item is { "node": {...}, "duration": 2 }.', p);
      ok = false;
      return;
    }
    const goodDuration = typeof duration === 'number' && Number.isFinite(duration) && duration >= 0;
    if (!goodDuration) {
      ctx.issues.add(
        'OMNI_SCENE_BAD_TIME',
        `A sequence item needs a duration in seconds >= 0, got ${show(duration)}.`,
        p,
      );
      ok = false;
    }
    if (!isObject(nodeRaw)) {
      ctx.issues.add(
        'OMNI_SCENE_BAD_FIELD',
        `A sequence item's node must be a node object, got ${show(nodeRaw)}.`,
        nodePath,
      );
      ok = false;
      return;
    }
    const spec = convertNode(w, nodeRaw, nodePath);
    if (spec === undefined) {
      ok = false;
      return;
    }
    items.push([spec, goodDuration ? (duration as number) : 0]);
    itemPaths.push(nodePath);
  });
  for (const key of ['start', 'gap'] as const) {
    if (raw[key] !== undefined && (typeof raw[key] !== 'number' || !Number.isFinite(raw[key]))) {
      ctx.issues.add('OMNI_SCENE_BAD_FIELD', `${key} must be seconds, got ${show(raw[key])}.`, at(path, key));
      ok = false;
    }
  }
  if (!ok) fail(w);
  const timing = (key: 'start' | 'gap'): { [k: string]: number } =>
    typeof raw[key] === 'number' && Number.isFinite(raw[key]) ? { [key]: raw[key] as number } : {};
  const out = sequence(items, { ...timing('start'), ...timing('gap') });
  out.forEach((spec, i) => {
    w.specPaths.set(spec, itemPaths[i] as string);
  });
  return out;
}

function convertNest(w: Walk, raw: Record<string, unknown>, path: string): NodeSpec | undefined {
  const { ctx } = w;
  checkKeys(ctx.issues, raw, NEST_KEYS, path, 'A nest');
  const id = claimId(w, raw.id, at(path, 'id'));
  const inner = w.convertNested(raw.nest, at(path, 'nest'));
  let ok = id !== undefined && inner !== undefined;
  const start = raw.start === undefined ? 0 : convertTime(ctx, raw.start, at(path, 'start'));
  const time = raw.time === undefined ? [] : convertTimeOps(ctx, raw.time, at(path, 'time'));
  const window = raw.window === undefined ? undefined : convertWindow(ctx, raw.window, at(path, 'window'));
  if (start === undefined || time === undefined || (raw.window !== undefined && window === undefined)) ok = false;
  for (const key of ['rate', 'x', 'y', 'scale', 'rotation', 'opacity'] as const) {
    if (raw[key] !== undefined && (typeof raw[key] !== 'number' || !Number.isFinite(raw[key]))) {
      ctx.issues.add('OMNI_SCENE_BAD_FIELD', `${key} must be a number, got ${show(raw[key])}.`, at(path, key));
      ok = false;
    }
  }
  if (raw.clip !== undefined && typeof raw.clip !== 'boolean') {
    ctx.issues.add('OMNI_SCENE_BAD_FIELD', `clip must be true or false, got ${show(raw.clip)}.`, at(path, 'clip'));
    ok = false;
  }
  if (!ok || inner === undefined || id === undefined || start === undefined || time === undefined) return fail(w, raw);
  const num = (key: string): { [k: string]: number } => (raw[key] === undefined ? {} : { [key]: raw[key] as number });
  const spec = nest(inner.ir, {
    id,
    start,
    ...num('rate'),
    ...(time.length === 0 ? {} : { time }),
    ...(window === undefined ? {} : { window }),
    ...(raw.clip === undefined ? {} : { clip: raw.clip as boolean }),
    ...num('x'),
    ...num('y'),
    ...num('scale'),
    ...num('rotation'),
    ...num('opacity'),
  });
  w.specPaths.set(spec, path);
  w.nestedPaths.set(spec, inner.paths);
  return spec;
}

function convertChildren(w: Walk, raw: unknown, path: string): NodeSpec[] {
  if (!Array.isArray(raw)) {
    w.ctx.issues.add('OMNI_SCENE_BAD_FIELD', `children must be a list of nodes, got ${show(raw)}.`, path);
    fail(w);
    return [];
  }
  const out: NodeSpec[] = [];
  let ok = true;
  raw.forEach((child, i) => {
    const p = at(path, i);
    let specs: NodeSpec[] | undefined;
    if (!isObject(child)) {
      w.ctx.issues.add(
        'OMNI_SCENE_BAD_FIELD',
        `A child must be a node object such as { "type": "rect" }, got ${show(child)}.`,
        p,
      );
      specs = undefined;
    } else if ('type' in child) {
      const spec = convertNode(w, child, p);
      specs = spec === undefined ? undefined : [spec];
    } else if ('stagger' in child) specs = convertStagger(w, child, p);
    else if ('sequence' in child) specs = convertSequence(w, child, p);
    else if ('nest' in child) {
      const spec = convertNest(w, child, p);
      specs = spec === undefined ? undefined : [spec];
    } else {
      w.ctx.issues.add(
        'OMNI_SCENE_MISSING_FIELD',
        'A node needs "type", for example { "type": "rect", "width": 100 } (or use "stagger", "sequence" or "nest").',
        at(p, 'type'),
      );
      specs = undefined;
    }
    if (specs === undefined) ok = false;
    else out.push(...specs);
  });
  if (!ok) fail(w);
  return out;
}

export type NodeTree = {
  root?: NodeSpec;
  children?: NodeSpec[];
  /** JSON path of every node id once composition() has named them. */
  paths: (ir: Composition) => Map<string, string>;
  /** False when some part failed to convert (and was left out). */
  ok: boolean;
  /** Ids of nodes that were left out. */
  dropped: ReadonlySet<string>;
};

/** Convert the scene's root or children. What fails is left out and reported; the rest is still converted. */
export function convertNodeTree(state: TreeState, root: unknown, children: unknown, path: string): NodeTree {
  const w: Walk = {
    ...state,
    specPaths: new WeakMap(),
    nestedPaths: new WeakMap(),
    ids: new Map(),
    dropped: new Set(),
    ok: true,
  };
  let rootSpec: NodeSpec | undefined;
  let childSpecs: NodeSpec[] | undefined;
  if (root !== undefined) {
    if (!isObject(root)) {
      state.ctx.issues.add('OMNI_SCENE_BAD_FIELD', `root must be a node object, got ${show(root)}.`, at(path, 'root'));
      w.ok = false;
    } else rootSpec = convertNode(w, root, at(path, 'root'));
    if (rootSpec === undefined) childSpecs = [];
  } else childSpecs = children === undefined ? [] : convertChildren(w, children, at(path, 'children'));
  const paths = (ir: Composition): Map<string, string> => {
    const out = new Map<string, string>();
    const visit = (spec: NodeSpec, id: string, fallback: string): void => {
      const here = w.specPaths.get(spec) ?? fallback;
      out.set(id, here);
      const nested = w.nestedPaths.get(spec);
      if (nested !== undefined) for (const [innerId, p] of nested) out.set(`${id}/${innerId}`, p);
      const anonymous = new Map<string, number>();
      for (const child of spec.children) {
        let childId = child.id;
        if (childId === undefined) {
          const n = anonymous.get(child.type) ?? 0;
          anonymous.set(child.type, n + 1);
          childId = `${id}/${child.type}-${n}`;
        }
        visit(child, childId, here);
      }
    };
    const top = rootSpec ?? { type: 'group', props: {}, children: childSpecs ?? [] };
    visit(top, rootSpec?.id ?? 'root', rootSpec === undefined ? '' : at(path, 'root'));
    if (!(ir.root in ir.nodes)) out.clear();
    return out;
  };
  return {
    ...(rootSpec === undefined ? { children: childSpecs ?? [] } : { root: rootSpec }),
    paths,
    ok: w.ok,
    dropped: w.dropped,
  };
}
