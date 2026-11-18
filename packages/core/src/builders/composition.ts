import { OmniError } from '../errors.ts';
import { compile, throwIssues } from '../evaluate/prepare.ts';
import { ID_SEGMENT } from '../evaluate/validate.ts';
import type {
  Anchor,
  AssetRef,
  AudioGraph,
  Composition,
  Fps,
  LayoutSpec,
  Node,
  Prop,
  ThemeRef,
  TimeOp,
  TimeRef,
} from '../ir/types.ts';
import { canonicalJson, deepFreeze, type Json } from '../json.ts';
import type { NodeTypeRegistry } from '../registry.ts';
import { type ClipInput, group, type NodeSpec } from './nodes.ts';

export type AnchorInput = Omit<Anchor, 'id'> & { id?: string };

export type CompositionInput = {
  id: string;
  width: number;
  height: number;
  /** Frames per second: an integer, or { num, den } such as { num: 30000, den: 1001 }. */
  fps: number | Fps;
  /** Seconds; rounded to whole frames. Give this or durationFrames. */
  duration?: number;
  durationFrames?: number;
  /** Unsigned 32-bit seed for every rng stream. Default 0. */
  seed?: number;
  theme?: ThemeRef;
  anchors?: Record<string, AnchorInput> | readonly Anchor[];
  assets?: Record<string, AssetRef>;
  audio?: AudioGraph;
  /** The root node. Default: a group with id "root" holding `children`. */
  root?: NodeSpec;
  children?: readonly NodeSpec[];
  /** Registry used to check node types and props. Default: the default registry. */
  registry?: NodeTypeRegistry;
  /**
   * Validate the result (default true). With false the IR is returned unchecked, for tools such as
   * @omni/scene that collect every problem themselves with validateComposition().
   */
  check?: boolean;
};

function toFps(fps: number | Fps): Fps {
  return typeof fps === 'number' ? { num: fps, den: 1 } : { num: fps.num, den: fps.den };
}

function prefixRef(ref: TimeRef, prefix: string): TimeRef {
  return typeof ref === 'number' ? ref : { ...ref, anchor: `${prefix}/${ref.anchor}` };
}

function prefixOps(ops: readonly TimeOp[] | undefined, prefix: string): TimeOp[] | undefined {
  return ops?.map((op): TimeOp => {
    if (op.op === 'shift') return { ...op, by: prefixRef(op.by, prefix) };
    if (op.op === 'remap') return { ...op, frames: op.frames.map((f) => ({ ...f, at: prefixRef(f.at, prefix) })) };
    return op;
  });
}

function prefixProp(prop: Prop, prefix: string): Prop {
  if (prop === null || typeof prop !== 'object' || Array.isArray(prop)) return prop;
  const p = prop as Record<string, unknown>;
  if (p.kind === 'keyframes' && Array.isArray(p.frames)) {
    return { ...p, frames: p.frames.map((f: { at: TimeRef }) => ({ ...f, at: prefixRef(f.at, prefix) })) } as Prop;
  }
  if (p.kind === 'tween' || p.kind === 'spring') return { ...p, start: prefixRef(p.start as TimeRef, prefix) } as Prop;
  return prop;
}

type Collected = { nodes: Record<string, Node>; anchors: Record<string, Anchor>; assets: Record<string, AssetRef> };

function mergeAsset(into: Record<string, AssetRef>, id: string, asset: AssetRef, path: string): void {
  const existing = into[id];
  if (existing !== undefined && canonicalJson(existing) !== canonicalJson(asset)) {
    throw new OmniError('OMNI_CORE_NEST_CONFLICT', `Asset "${id}" is defined twice with different content.`, { path });
  }
  into[id] = asset;
}

/** Layout keys whose value names another node: a bare id, or `{ to: id, ... }` (@omni/layout's relations). */
const LAYOUT_REFS = new Set(['below', 'above', 'leftOf', 'rightOf', 'alignX', 'alignY', 'centerIn', 'inside']);

/** A nested node's layout with its references to sibling nodes prefixed (`frame`, `safe`, `parent` stay). */
function prefixLayout(layout: Json, prefix: string, ids: ReadonlySet<string>): Json {
  if (Array.isArray(layout)) return layout.map((v) => prefixLayout(v, prefix, ids));
  if (layout === null || typeof layout !== 'object') return layout;
  const out: Record<string, Json> = {};
  for (const [key, value] of Object.entries(layout)) {
    const ref = (key === 'to' || LAYOUT_REFS.has(key)) && typeof value === 'string' && ids.has(value);
    out[key] = ref ? `${prefix}/${value as string}` : prefixLayout(value as Json, prefix, ids);
  }
  return out;
}

/** Inline a nested composition's nodes and anchors under the nest group, with ids prefixed by `prefix/`. */
function inlineNested(inner: Composition, prefix: string, parent: string, out: Collected): string {
  const ids = new Set(Object.keys(inner.nodes));
  for (const [id, node] of Object.entries(inner.nodes)) {
    const props: Record<string, Prop> = {};
    for (const [name, prop] of Object.entries(node.props)) props[name] = prefixProp(prop, prefix);
    const time = prefixOps(node.time, prefix);
    const copy: Node = {
      ...node,
      id: `${prefix}/${id}`,
      parent: node.parent === undefined ? parent : `${prefix}/${node.parent}`,
      children: node.children.map((child) => `${prefix}/${child}`),
      props,
      ...(node.window === undefined
        ? {}
        : { window: [prefixRef(node.window[0], prefix), prefixRef(node.window[1], prefix)] }),
      ...(time === undefined ? {} : { time }),
      ...(node.layout === undefined ? {} : { layout: prefixLayout(node.layout, prefix, ids) as LayoutSpec }),
    };
    if (copy.id in out.nodes)
      throw new OmniError('OMNI_CORE_DUPLICATE_ID', `Two nodes have id "${copy.id}".`, { path: `nodes.${copy.id}` });
    out.nodes[copy.id] = copy;
  }
  for (const [id, anchor] of Object.entries(inner.anchors)) {
    const pid = `${prefix}/${id}`;
    out.anchors[pid] = { ...anchor, id: pid, scope: anchor.scope === undefined ? prefix : `${prefix}/${anchor.scope}` };
  }
  for (const [id, asset] of Object.entries(inner.assets)) mergeAsset(out.assets, id, asset, `assets.${id}`);
  return `${prefix}/${inner.root}`;
}

function flatten(spec: NodeSpec, id: string, parent: string | undefined, out: Collected): void {
  if (id in out.nodes)
    throw new OmniError('OMNI_CORE_DUPLICATE_ID', `Two nodes have id "${id}".`, { path: `nodes.${id}` });
  const children: string[] = [];
  const node: Node = {
    id,
    type: spec.type,
    children,
    props: { ...spec.props },
    ...(parent === undefined ? {} : { parent }),
    ...(spec.window === undefined ? {} : { window: spec.window }),
    ...(spec.time === undefined ? {} : { time: [...spec.time] }),
    ...(spec.layout === undefined ? {} : { layout: spec.layout }),
    ...(spec.meta === undefined ? {} : { meta: spec.meta }),
  };
  out.nodes[id] = node;
  if (spec.nested !== undefined) children.push(inlineNested(spec.nested, id, id, out));
  const anonymous = new Map<string, number>();
  for (const child of spec.children) {
    let childId: string;
    if (child.id === undefined) {
      const n = anonymous.get(child.type) ?? 0;
      anonymous.set(child.type, n + 1);
      childId = `${id}/${child.type}-${n}`;
    } else {
      if (!ID_SEGMENT.test(child.id)) {
        throw new OmniError('OMNI_CORE_BAD_ID', `Node id "${child.id}" has characters that are not allowed.`, {
          path: `nodes.${child.id}`,
        });
      }
      childId = child.id;
    }
    children.push(childId);
    flatten(child, childId, id, out);
  }
}

/**
 * Build a composition IR from node specs. Anonymous nodes get ids derived from
 * their path (`root/rect-0` is the first anonymous rect under root). The result
 * is validated and frozen; problems throw an OmniError listing all of them.
 */
export function composition(input: CompositionInput): Composition {
  const fps = toFps(input.fps);
  const durationFrames =
    input.durationFrames ??
    (input.duration === undefined ? Number.NaN : Math.round((input.duration * fps.num) / fps.den));
  const rootSpec = input.root ?? group({ id: 'root', children: input.children ?? [] });
  const rootId = rootSpec.id ?? 'root';
  if (!ID_SEGMENT.test(rootId))
    throw new OmniError('OMNI_CORE_BAD_ID', `Node id "${rootId}" has characters that are not allowed.`);
  const out: Collected = { nodes: {}, anchors: {}, assets: {} };
  for (const [id, asset] of Object.entries(input.assets ?? {})) mergeAsset(out.assets, id, asset, `assets.${id}`);
  flatten(rootSpec, rootId, undefined, out);
  const declared: Anchor[] = Array.isArray(input.anchors)
    ? (input.anchors as Anchor[])
    : Object.entries((input.anchors ?? {}) as Record<string, AnchorInput>).map(([id, a]) => ({ ...a, id: a.id ?? id }));
  for (const anchor of declared) {
    if (anchor.id in out.anchors) {
      throw new OmniError('OMNI_CORE_NEST_CONFLICT', `Anchor "${anchor.id}" is defined twice.`, {
        path: `anchors.${anchor.id}`,
      });
    }
    out.anchors[anchor.id] = anchor;
  }
  const ir: Composition = {
    irVersion: 1,
    id: input.id,
    width: input.width,
    height: input.height,
    fps,
    durationFrames,
    seed: input.seed ?? 0,
    ...(input.theme === undefined ? {} : { theme: input.theme }),
    root: rootId,
    nodes: out.nodes,
    anchors: out.anchors,
    audio: input.audio ?? {},
    assets: out.assets,
  };
  if (input.check === false) return deepFreeze(ir);
  const issues: OmniError[] = [];
  compile(ir, input.registry === undefined ? {} : { registry: input.registry }, issues);
  if (issues.length > 0) throwIssues(issues);
  return deepFreeze(ir);
}

export type NestOptions = {
  /** Id of the group that holds the nested composition; prefixes every inner id. */
  id: string;
  /** Outer time at which the nested composition starts. Default 0. */
  start?: TimeRef;
  /** Playback rate. Default 1. */
  rate?: number;
  /** More time ops, applied after start and rate (loop, hold, remap, ramp). */
  time?: readonly TimeOp[];
  /** Visible while the nested composition's time is in [start, end). Default [0, its duration). */
  window?: [TimeRef, TimeRef];
  /** Clip to the nested composition's bounds. Default true. */
  clip?: boolean;
  /** Where the nested canvas's top-left corner goes. Default 0, 0. */
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
  opacity?: number;
};

/**
 * Embed a whole composition as a group. Its nodes and anchors are inlined with
 * ids prefixed by `${id}/`; its anchors keep their meaning because they are
 * scoped to the group's local timeline, which is the nested composition's time.
 * Rotation and scale pivot on the nested canvas's center.
 */
export function nest(inner: Composition, options: NestOptions): NodeSpec {
  if (!ID_SEGMENT.test(options.id))
    throw new OmniError('OMNI_CORE_BAD_ID', `Node id "${options.id}" has characters that are not allowed.`);
  const innerDuration = (inner.durationFrames * inner.fps.den) / inner.fps.num;
  const time: TimeOp[] = [{ op: 'shift', by: options.start ?? 0 }];
  if (options.rate !== undefined && options.rate !== 1) time.push({ op: 'rate', rate: options.rate });
  time.push(...(options.time ?? []));
  const clip: ClipInput | null =
    options.clip === false ? null : { shape: 'rect', x: 0, y: 0, width: inner.width, height: inner.height };
  const spec = group({
    id: options.id,
    x: options.x ?? 0,
    y: options.y ?? 0,
    originX: inner.width / 2,
    originY: inner.height / 2,
    ...(options.scale === undefined ? {} : { scale: options.scale }),
    ...(options.rotation === undefined ? {} : { rotation: options.rotation }),
    ...(options.opacity === undefined ? {} : { opacity: options.opacity }),
    clip,
    time,
    window: options.window ?? [0, innerDuration],
    meta: {
      nested: {
        id: inner.id,
        width: inner.width,
        height: inner.height,
        fps: inner.fps,
        durationFrames: inner.durationFrames,
        audio: inner.audio,
      },
    },
  });
  return { ...spec, nested: inner };
}
