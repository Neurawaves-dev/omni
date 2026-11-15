/**
 * The scene summary the model reads each turn and receives after an
 * interruption: every node's id, type, bounds and visibility at a session
 * time, from evaluating the scene there. Bound props are listed by name; their
 * values are left out unless asked for, so the speech stays qualitative while
 * the screen shows exact numbers (R15.4). Browser-safe.
 */
import { type DrawOp, type Json, type Mat2D, prepare } from '@omni/core';
import type { LiveScene } from './live-scene.ts';

export type SummaryNode = {
  id: string;
  type: string;
  /** Bounds in canvas pixels, rounded: [x, y, width, height] of the drawn area. */
  bounds: [number, number, number, number] | null;
  visible: boolean;
  /** The text of a text node. */
  text?: string;
  /** Props bound to live values (their values are on screen, not in the speech). */
  bound?: string[];
  /** The bound values, only with `values: true`. */
  values?: Record<string, Json>;
};

export type SceneSummary = {
  width: number;
  height: number;
  /** Session seconds the summary describes. */
  time: number;
  nodes: SummaryNode[];
};

type Box = [number, number, number, number];

const apply = (m: Mat2D, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

function transformBox(m: Mat2D, x: number, y: number, w: number, h: number): Box {
  const pts = [apply(m, x, y), apply(m, x + w, y), apply(m, x, y + h), apply(m, x + w, y + h)];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Rough bounds of path data: the box around its coordinates (control points included). */
export function pathBox(d: string): [number, number, number, number] | null {
  const nums = (d.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number);
  if (nums.length < 2) return null;
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (let i = 0; i + 1 < nums.length; i += 2) {
    const x = nums[i] as number;
    const y = nums[i + 1] as number;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return [x0, y0, x1 - x0, y1 - y0];
}

function opBox(op: DrawOp): Box | null {
  switch (op.op) {
    case 'rect':
    case 'ellipse':
      return transformBox(op.matrix, op.rect.x, op.rect.y, op.rect.width, op.rect.height);
    case 'image':
      return transformBox(op.matrix, op.dst.x, op.dst.y, op.dst.width, op.dst.height);
    case 'path': {
      const b = pathBox(op.d);
      return b === null ? null : transformBox(op.matrix, b[0], b[1], b[2], b[3]);
    }
    case 'custom': {
      const data = op.data as { width?: unknown; height?: unknown; box?: { x?: unknown; y?: unknown } } | null;
      const w = typeof data?.width === 'number' ? data.width : 0;
      const h = typeof data?.height === 'number' ? data.height : 0;
      return transformBox(op.matrix, -w / 2, -h / 2, w, h);
    }
    default:
      return null;
  }
}

const union = (a: Box | undefined, b: Box): Box =>
  a === undefined ? b : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

export type SummaryOptions = {
  /** Include bound values. Default false. */
  values?: boolean;
  /** Leave out nodes that are not visible. Default false. */
  visibleOnly?: boolean;
};

/** Summarize the scene at session time t. Hidden nodes keep the bounds they would have if shown. */
export function summarize(scene: LiveScene, t: number, options: SummaryOptions = {}): SceneSummary {
  const ir = scene.ir;
  const time = Math.max(0, t);
  const drivers = { drivers: scene.drivers };
  const state = prepare(ir, { registry: scene.registry }).evaluate(time, drivers);
  // A probe with everything shown gives the bounds of hidden nodes too.
  const probeNodes: typeof ir.nodes = {};
  for (const [id, node] of Object.entries(ir.nodes)) {
    const { window: _window, ...rest } = node;
    probeNodes[id] = { ...rest, props: { ...node.props, opacity: 1, visible: true } };
  }
  const probe = prepare({ ...ir, nodes: probeNodes }, { registry: scene.registry }).evaluate(time, drivers);
  const boxes = new Map<string, Box>();
  const shown = new Set<string>();
  for (const op of probe.ops) {
    if (op.op === 'begin' || op.op === 'end') continue;
    const box = opBox(op);
    if (box !== null) boxes.set(op.id, union(boxes.get(op.id), box));
  }
  const stack: { id: string; opacity: number }[] = [];
  for (const op of state.ops) {
    if (op.op === 'begin') {
      stack.push({ id: op.id, opacity: op.opacity });
      continue;
    }
    if (op.op === 'end') {
      stack.pop();
      continue;
    }
    const opacity = op.opacity * stack.reduce((a, s) => a * s.opacity, 1);
    if (opacity > 0.01) shown.add(op.id);
  }
  // Groups take the union of their descendants.
  const bounds = (id: string): Box | undefined => {
    const own = boxes.get(id);
    const node = ir.nodes[id];
    let box = own;
    for (const child of node?.children ?? []) {
      const b = bounds(child);
      if (b !== undefined) box = union(box, b);
      if (shown.has(child)) shown.add(id);
    }
    return box;
  };
  const bound = new Map<string, string[]>();
  for (const b of scene.bindings) bound.set(b.id, [...(bound.get(b.id) ?? []), b.prop]);
  const nodes: SummaryNode[] = [];
  const visit = (id: string) => {
    const node = ir.nodes[id];
    if (node === undefined) return;
    if (id !== ir.root) {
      const box = bounds(id);
      const entry: SummaryNode = {
        id,
        type: node.type,
        bounds: box === undefined ? null : ([box[0], box[1], box[2] - box[0], box[3] - box[1]].map(Math.round) as Box),
        visible: shown.has(id),
      };
      const text = node.props.text;
      if (node.type === 'text' && typeof text === 'string') entry.text = text;
      const props = bound.get(id);
      if (props !== undefined) {
        entry.bound = props;
        if (options.values === true) {
          entry.values = Object.fromEntries(
            props.map((p) => {
              const b = scene.bindings.find((x) => x.id === id && x.prop === p);
              return [p, (b === undefined ? null : scene.latest(b.source)) ?? null];
            }),
          );
        }
      }
      if (options.visibleOnly !== true || entry.visible) nodes.push(entry);
    }
    for (const child of node.children) visit(child);
  };
  visit(ir.root);
  return { width: ir.width, height: ir.height, time: Math.round(t * 1000) / 1000, nodes };
}
