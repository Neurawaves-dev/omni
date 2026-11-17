/**
 * IR to JSON scene: the inverse of compileScene. Ids that composition()
 * would derive are left out, nested compositions become { nest }, and every
 * animation is written in full, so compiling the printed scene gives the
 * same IR, byte for byte (P11). TS function expressions cannot be printed;
 * every such prop is reported at once.
 */
import {
  type Anchor,
  type Composition,
  defaultRegistry,
  type Json,
  type JsonObject,
  type Node,
  type NodeTypeRegistry,
  OmniError,
  type Prop,
  type TimeOp,
  type TimeRef,
} from '@omni/core';
import { sceneError } from '../errors.ts';
import { OMNI_LANG } from '../expr/language.ts';
import { at, isObject } from './issues.ts';
import { STRUCTURAL_KEYS } from './nodes.ts';
import type { Scene, SceneAudio, SceneChild, SceneNode } from './types.ts';

/** The $schema URL printed scenes carry. */
export const SCENE_SCHEMA_URL = 'https://omni.neurawaves.dev/schema/scene.schema.json';

const ID = /^[A-Za-z0-9_][A-Za-z0-9_.:-]*$/;
const NEST_PROPS = new Set(['x', 'y', 'originX', 'originY', 'scale', 'rotation', 'opacity', 'clip']);

type Printer = { problems: OmniError[]; registry: NodeTypeRegistry };

function problem(p: Printer, message: string, path: string): void {
  p.problems.push(sceneError('OMNI_SCENE_UNPRINTABLE', message, { path }));
}

/** Keys written first in objects, in this order; the rest follow in alphabetical order. */
const FIRST = ['type', 'kind', 'shape', 'name', 'op', 'id', 'role', 'src', 'from', 'to', 'at', 'value', 'start'];

/** Order every object's keys the same way whatever order the IR holds them in, so printing is canonical. */
export function tidy(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(tidy);
  if (!isObject(value)) return value;
  const keys = Object.keys(value).sort((a, b) => {
    const ia = FIRST.indexOf(a);
    const ib = FIRST.indexOf(b);
    if (ia >= 0 || ib >= 0) return (ia < 0 ? FIRST.length : ia) - (ib < 0 ? FIRST.length : ib);
    return a < b ? -1 : a > b ? 1 : 0;
  });
  return Object.fromEntries(keys.map((k) => [k, tidy(value[k])]));
}

/** Natural order for ids: word-2 before word-10. */
export function naturalCompare(a: string, b: string): number {
  const pa = a.split(/(\d+)/);
  const pb = b.split(/(\d+)/);
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const x = pa[i] as string;
    const y = pb[i] as string;
    if (x === y) continue;
    if (i % 2 === 1 && x.length <= 15 && y.length <= 15) return Number(x) - Number(y) || (x < y ? -1 : 1);
    return x < y ? -1 : 1;
  }
  return pa.length - pb.length;
}

/** Fields in a fixed order, then any others in alphabetical order, leaving out the absent ones. */
function ordered(value: Record<string, unknown>, order: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of order) if (value[key] !== undefined) out[key] = tidy(value[key]);
  for (const key of Object.keys(value).sort())
    if (!(key in out) && value[key] !== undefined) out[key] = tidy(value[key]);
  return out;
}

/** A prop as the scene writes it. Tweens always carry their easing, since the scene default is not linear. */
function printProp(p: Printer, prop: Prop, path: string): unknown {
  if (!isObject(prop)) return tidy(prop);
  const v = prop as Record<string, unknown>;
  switch (v.kind) {
    case 'expr':
      if (v.lang !== OMNI_LANG) {
        problem(p, `This ${String(v.lang)} expression cannot be written as JSON: ${String(v.src).slice(0, 80)}`, path);
        return null;
      }
      return { kind: 'expr', src: v.src };
    case 'tween':
      return ordered({ ...v, easing: v.easing ?? 'linear' }, ['kind', 'from', 'to', 'start', 'duration', 'easing']);
    case 'keyframes':
      return {
        kind: 'keyframes',
        frames: (v.frames as { at: TimeRef; value: Json; easing?: Json }[]).map((f) =>
          tidy(f.easing === undefined ? [f.at, f.value] : [f.at, f.value, f.easing]),
        ),
      };
    case 'spring':
      return ordered(v, ['kind', 'from', 'to', 'start', 'stiffness', 'damping', 'mass', 'velocity', 'precision']);
    case 'driver':
      return ordered(v, ['kind', 'source', 'default']);
    default:
      return tidy(prop);
  }
}

function printNode(p: Printer, ir: Composition, id: string, explicitId: boolean, path: string): SceneChild {
  const node = ir.nodes[id] as Node;
  const nested = node.meta?.nested;
  if (
    node.type === 'group' &&
    isObject(nested) &&
    node.children.length === 1 &&
    node.children[0]?.startsWith(`${id}/`)
  ) {
    return printNest(p, ir, id, path);
  }
  const out: SceneNode = { type: node.type };
  if (explicitId) {
    if (!ID.test(id)) problem(p, `Node id "${id}" cannot be written in a scene.`, at(path, 'id'));
    out.id = id;
  }
  const type = p.registry.get(node.type);
  // Props in the type's order (common transform props first), then any others alphabetically.
  const order = type === undefined ? [] : Object.keys(type.props);
  const names = Object.keys(node.props).sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0 || ib >= 0) return ia >= 0 ? -1 : 1;
    return a < b ? -1 : 1;
  });
  for (const name of names) {
    const prop = node.props[name] as Prop;
    if ((STRUCTURAL_KEYS as readonly string[]).includes(name)) {
      problem(p, `Prop "${name}" of type "${node.type}" has the name of a node field.`, at(path, name));
      continue;
    }
    if (type !== undefined && !(name in type.props)) {
      problem(p, `Node type "${node.type}" has no prop "${name}".`, at(path, name));
    }
    out[name] = printProp(p, prop, at(path, name));
  }
  if (node.window !== undefined) out.window = tidy(node.window) as NonNullable<SceneNode['window']>;
  if (node.time !== undefined) out.time = tidy(node.time) as NonNullable<SceneNode['time']>;
  if (node.layout !== undefined) out.layout = tidy(node.layout) as JsonObject;
  if (node.meta !== undefined) out.meta = tidy(node.meta) as JsonObject;
  if (node.children.length > 0) out.children = printChildren(p, ir, id, node.children, at(path, 'children'));
  return out;
}

function printChildren(
  p: Printer,
  ir: Composition,
  parent: string,
  children: readonly string[],
  path: string,
): SceneChild[] {
  const anonymous = new Map<string, number>();
  return children.map((child, i) => {
    const type = (ir.nodes[child] as Node).type;
    const n = anonymous.get(type) ?? 0;
    const derived = child === `${parent}/${type}-${n}`;
    if (derived) anonymous.set(type, n + 1);
    return printNode(p, ir, child, !derived, at(path, i));
  });
}

const unprefix = (ref: TimeRef, prefix: string): TimeRef =>
  typeof ref === 'number' || !ref.anchor.startsWith(prefix) ? ref : { ...ref, anchor: ref.anchor.slice(prefix.length) };

function unprefixProp(prop: Prop, prefix: string): Prop {
  if (!isObject(prop)) return prop;
  const v = prop as Record<string, unknown>;
  if (v.kind === 'keyframes' && Array.isArray(v.frames)) {
    return { ...v, frames: v.frames.map((f: { at: TimeRef }) => ({ ...f, at: unprefix(f.at, prefix) })) } as Prop;
  }
  if (v.kind === 'tween' || v.kind === 'spring') return { ...v, start: unprefix(v.start as TimeRef, prefix) } as Prop;
  return prop;
}

function unprefixOps(ops: readonly TimeOp[], prefix: string): TimeOp[] {
  return ops.map((op): TimeOp => {
    if (op.op === 'shift') return { ...op, by: unprefix(op.by, prefix) };
    if (op.op === 'remap') return { ...op, frames: op.frames.map((f) => ({ ...f, at: unprefix(f.at, prefix) })) };
    return op;
  });
}

/** The composition nest() inlined under a group, rebuilt from the group's inner nodes and anchors. */
function innerComposition(ir: Composition, id: string): Composition {
  const prefix = `${id}/`;
  const group = ir.nodes[id] as Node;
  const meta = group.meta?.nested as Record<string, unknown>;
  const nodes: Record<string, Node> = {};
  for (const [nid, node] of Object.entries(ir.nodes)) {
    if (!nid.startsWith(prefix)) continue;
    const inner = nid.slice(prefix.length);
    const props: Record<string, Prop> = {};
    for (const [name, prop] of Object.entries(node.props)) props[name] = unprefixProp(prop, prefix);
    const copy: Node = {
      ...node,
      id: inner,
      children: node.children.map((c) => c.slice(prefix.length)),
      props,
      ...(node.window === undefined
        ? {}
        : { window: [unprefix(node.window[0], prefix), unprefix(node.window[1], prefix)] }),
      ...(node.time === undefined ? {} : { time: unprefixOps(node.time, prefix) }),
    };
    if (node.parent === id) delete copy.parent;
    else if (node.parent !== undefined) copy.parent = node.parent.slice(prefix.length);
    nodes[inner] = copy;
  }
  const anchors: Record<string, Anchor> = {};
  for (const [aid, anchor] of Object.entries(ir.anchors)) {
    if (!aid.startsWith(prefix)) continue;
    const inner = aid.slice(prefix.length);
    const { scope, ...rest } = anchor;
    anchors[inner] = {
      ...rest,
      id: inner,
      ...(scope === undefined || scope === id ? {} : { scope: scope.slice(prefix.length) }),
    };
  }
  return {
    irVersion: 1,
    id: meta.id as string,
    width: meta.width as number,
    height: meta.height as number,
    fps: meta.fps as Composition['fps'],
    durationFrames: meta.durationFrames as number,
    seed: 0,
    root: (group.children[0] as string).slice(prefix.length),
    nodes,
    anchors,
    audio: (meta.audio ?? {}) as JsonObject,
    assets: {},
  };
}

function printNest(p: Printer, ir: Composition, id: string, path: string): SceneChild {
  const group = ir.nodes[id] as Node;
  const inner = innerComposition(ir, id);
  const out: Record<string, unknown> = { nest: printComposition(p, inner, at(path, 'nest'), true), id };
  for (const name of Object.keys(group.props)) {
    if (!NEST_PROPS.has(name))
      problem(p, `The nest group "${id}" has a prop nest() does not set: "${name}".`, at(path, name));
  }
  const ops = group.time ?? [];
  const first = ops[0];
  if (first?.op !== 'shift') {
    problem(p, `The nest group "${id}" does not start with the shift nest() adds.`, at(path, 'time'));
    return out as SceneChild;
  }
  if (first.by !== 0) out.start = tidy(first.by);
  let rest = ops.slice(1);
  const second = rest[0];
  if (second?.op === 'rate' && second.rate !== 1) {
    out.rate = second.rate;
    rest = rest.slice(1);
  }
  if (rest.length > 0) out.time = tidy(rest);
  const duration = (inner.durationFrames * inner.fps.den) / inner.fps.num;
  const window = group.window;
  if (window !== undefined && !(window[0] === 0 && window[1] === duration)) out.window = tidy(window);
  if (group.props.clip === null) out.clip = false;
  for (const name of ['x', 'y'] as const)
    if (group.props[name] !== undefined && group.props[name] !== 0) out[name] = group.props[name];
  for (const name of ['scale', 'rotation', 'opacity'] as const)
    if (group.props[name] !== undefined) out[name] = group.props[name];
  return out as SceneChild;
}

const isPlainRoot = (node: Node): boolean =>
  node.id === 'root' &&
  node.type === 'group' &&
  Object.keys(node.props).length === 0 &&
  node.window === undefined &&
  node.time === undefined &&
  node.layout === undefined &&
  node.meta === undefined;

/** Seconds that round back to the frame count, written when they are short. */
function durationOf(ir: Composition): { duration: number } | { durationFrames: number } {
  const seconds = (ir.durationFrames * ir.fps.den) / ir.fps.num;
  const short = Math.round(seconds * 1000) / 1000 === seconds;
  return short && Math.round((seconds * ir.fps.num) / ir.fps.den) === ir.durationFrames
    ? { duration: seconds }
    : { durationFrames: ir.durationFrames };
}

function printComposition(p: Printer, ir: Composition, path: string, nested: boolean): Scene {
  const scene: Scene = {
    ...(nested ? {} : { $schema: SCENE_SCHEMA_URL }),
    id: ir.id,
    width: ir.width,
    height: ir.height,
    fps: ir.fps.den === 1 ? ir.fps.num : { num: ir.fps.num, den: ir.fps.den },
    ...durationOf(ir),
  } as Scene;
  if (!nested || ir.seed !== 0) scene.seed = ir.seed;
  if (ir.theme !== undefined)
    scene.theme = ir.theme.tokens === undefined ? { id: ir.theme.id } : { id: ir.theme.id, tokens: ir.theme.tokens };
  const nests = Object.entries(ir.nodes)
    .filter(([, n]) => n.type === 'group' && isObject(n.meta?.nested))
    .map(([nid]) => `${nid}/`);
  const anchors = Object.entries(ir.anchors).filter(([aid]) => !nests.some((prefix) => aid.startsWith(prefix)));
  if (anchors.length > 0) {
    anchors.sort(([a], [b]) => naturalCompare(a, b));
    scene.anchors = Object.fromEntries(
      anchors.map(([aid, anchor]) => {
        const { id: _id, ...rest } = anchor;
        return [aid, ordered(rest, ['kind', 'ref', 'time', 'end', 'scope'])];
      }),
    ) as NonNullable<Scene['anchors']>;
  }
  const assets = Object.keys(ir.assets).sort(naturalCompare);
  if (assets.length > 0) {
    scene.assets = Object.fromEntries(
      assets.map((id) => [
        id,
        ordered(ir.assets[id] as never, ['kind', 'src', 'width', 'height', 'duration', 'sha256']),
      ]),
    ) as NonNullable<Scene['assets']>;
  }
  const audio = ir.audio as Record<string, unknown>;
  if (Object.keys(audio).length > 0) {
    const extra = Object.keys(audio).filter((k) => !['version', 'nodes', 'output', 'master'].includes(k));
    if (audio.version !== 1 || extra.length > 0 || !isObject(audio.nodes)) {
      problem(p, 'The audio graph is not a version 1 graph of { nodes, output, master }.', at(path, 'audio'));
    } else {
      scene.audio = {
        nodes: Object.keys(audio.nodes)
          .sort(naturalCompare)
          .map((id) => tidy((audio.nodes as Record<string, unknown>)[id])) as SceneAudio['nodes'],
        output: audio.output as string,
        ...(audio.master === undefined ? {} : { master: tidy(audio.master) as JsonObject }),
      };
    }
  }
  const root = ir.nodes[ir.root] as Node;
  if (isPlainRoot(root)) {
    scene.children = printChildren(p, ir, ir.root, root.children, at(path, 'children'));
  } else {
    scene.root = printNode(p, ir, ir.root, ir.root !== 'root', at(path, 'root')) as SceneNode;
  }
  return scene;
}

export type PrintOptions = { registry?: NodeTypeRegistry };

/** Write a composition as a JSON scene. Throws OMNI_SCENE_UNPRINTABLE listing every part that cannot be written. */
export function printScene(ir: Composition, options: PrintOptions = {}): Scene {
  const p: Printer = { problems: [], registry: options.registry ?? defaultRegistry };
  const scene = printComposition(p, ir, '', false);
  const first = p.problems[0];
  if (first !== undefined) {
    throw new OmniError(
      first.code,
      p.problems.length === 1 ? first.message : `${first.message} (and ${p.problems.length - 1} more)`,
      {
        ...(first.path === undefined ? {} : { path: first.path }),
        hint: first.hint,
        details: { issues: p.problems.map((e) => e.toJSON()) },
      },
    );
  }
  return JSON.parse(JSON.stringify(scene)) as Scene;
}

/** One line, with a space inside braces and after colons and commas: { "a": [1, 2] }. */
function inline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${inline(v)}`);
    return entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`;
  }
  return JSON.stringify(value);
}

function pretty(value: unknown, indent: string, width: number, lead = 0): string {
  const flat = inline(value);
  // lead: what precedes the value on its line (a key); 1 more for a trailing comma.
  if (indent.length + lead + flat.length + 1 <= width || value === null || typeof value !== 'object') return flat;
  const inner = `${indent}  `;
  if (Array.isArray(value)) return `[\n${value.map((v) => inner + pretty(v, inner, width)).join(',\n')}\n${indent}]`;
  const entries = Object.entries(value).map(([k, v]) => {
    const key = `${JSON.stringify(k)}: `;
    return inner + key + pretty(v, inner, width, key.length);
  });
  return `{\n${entries.join(',\n')}\n${indent}}`;
}

/** A scene as text: two-space JSON, each value on one line when it fits in 120 columns, and a trailing newline. */
export function sceneText(scene: Scene): string {
  return `${pretty(scene, '', 120)}\n`;
}
