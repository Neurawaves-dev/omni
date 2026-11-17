/**
 * The resolved state of a scene at one time, read from the engine itself. This
 * file is browser-safe (it imports no Node module and no font loader): the
 * `omni inspect` command reaches it through state.ts, which waits for the
 * fonts first, and the studio's inspector reaches it through `@omni/agent/inspect`
 * after its own fonts are loaded.
 *
 * `prepare` compiles the composition and `evaluate` walks it, so every value
 * here is what a renderer would draw: animation, expressions, time ops and
 * the layout pass already applied. A probe node (a hidden group appended to
 * the root) has one expression prop; evaluating the frame runs it, and it
 * asks the evaluator for every prop of every node through `ctx.prop`, the
 * same call expressions use. Nothing is re-derived from the IR.
 */
import {
  applyTimeOps,
  type Composition,
  type DrawOp,
  expr,
  type FrameState,
  IDENTITY,
  isOmniError,
  type LayoutSolution,
  localMatrix,
  type Mat2D,
  multiply,
  type Node,
  type PlanNode,
  prepare,
  type Rect,
} from '@omni/core';
import type { LayoutReport } from '@omni/layout';

const PROBE_ID = '__omni_probe';

export type NodeState = {
  id: string;
  type: string;
  parent: string | null;
  children: string[];
  depth: number;
  /** The node's local time in seconds, after its time operations. */
  local: number;
  /** Visibility window in local seconds, or null. */
  window: [number, number] | null;
  inWindow: boolean;
  /** The resolved `visible` prop. */
  visible: boolean;
  /** The resolved `opacity` prop (this node only). */
  opacity: number;
  /** This node and every ancestor are in their windows, visible and above opacity 0. */
  shown: boolean;
  /** The nearest ancestor-or-self that hides this node, with the reason; null when shown. */
  hiddenBy: { id: string; reason: 'window' | 'visible' | 'opacity' } | null;
  /** The product of opacity from the root down to this node. */
  effectiveOpacity: number;
  /** World matrix: local space to canvas pixels. */
  world: Mat2D;
  /** Where the node's origin lands on the canvas. */
  position: [number, number];
  /** Every prop, resolved at this time (layout applied). */
  props: Record<string, unknown>;
  /** Props that failed to evaluate, with the error code or message. */
  errors: Record<string, string>;
  /** Props the layout pass set at this time. */
  layoutSet: string[];
  /** Draw ops with this node's id in the frame's draw list. */
  ops: number;
  /** Canvas-space bounding box of its first rect, ellipse or image op, when it has one. */
  box: Rect | null;
};

export type SceneState = {
  id: string;
  t: number;
  frame: number;
  duration: number;
  width: number;
  height: number;
  fps: number;
  theme: string | null;
  root: string;
  /** Node ids in draw order, parents before children. */
  order: string[];
  nodes: Record<string, NodeState>;
  /** The layout pass's report at this time, or null when the scene has no layout. */
  layout: LayoutReport | null;
  /** Length of the frame's draw list. */
  opCount: number;
  /** The frame's draw ops, for tools that need them. */
  frameState: FrameState;
};

/** A copy of the composition with the probe attached to the root. */
function withProbe(ir: Composition, probe: (ctx: { prop(id: string, name: string): unknown }) => void): Composition {
  const root = ir.nodes[ir.root] as Node;
  const node: Node = {
    id: PROBE_ID,
    type: 'group',
    parent: ir.root,
    children: [],
    props: {
      opacity: expr((ctx) => {
        probe(ctx);
        return 0;
      }),
    },
  };
  return {
    ...ir,
    nodes: { ...ir.nodes, [ir.root]: { ...root, children: [...root.children, PROBE_ID] }, [PROBE_ID]: node },
  };
}

const num = (value: unknown, fallback: number): number => (typeof value === 'number' ? value : fallback);

function aabb(op: DrawOp): Rect | null {
  if (op.op !== 'rect' && op.op !== 'ellipse' && op.op !== 'image') return null;
  const r = op.op === 'image' ? op.dst : op.rect;
  const [a, b, c, d, e, f] = op.matrix;
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [x, y] of [
    [r.x, r.y],
    [r.x + r.width, r.y],
    [r.x, r.y + r.height],
    [r.x + r.width, r.y + r.height],
  ] as const) {
    xs.push(a * x + c * y + e);
    ys.push(b * x + d * y + f);
  }
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  return { x: x0, y: y0, width: Math.max(...xs) - x0, height: Math.max(...ys) - y0 };
}

/** A scene prepared once, that answers for any time. Text layout needs its fonts loaded before `at` is called. */
export type Inspector = {
  /** The resolved state of every node at `t` seconds. */
  at(t: number): SceneState;
};

/**
 * Prepare a scene for inspection. The composition is compiled once, so asking again for another time (a playhead
 * moving along a timeline) costs one evaluation, not a new compile.
 */
export function createInspector(ir: Composition): Inspector {
  const values = new Map<string, Record<string, unknown>>();
  const errors = new Map<string, Record<string, string>>();
  let names: [string, string[]][] = [];
  const prepared = prepare(
    withProbe(ir, (ctx) => {
      for (const [id, keys] of names) {
        const props: Record<string, unknown> = {};
        const failed: Record<string, string> = {};
        for (const key of keys) {
          try {
            props[key] = ctx.prop(id, key);
          } catch (error) {
            failed[key] = isOmniError(error) ? `${error.code}: ${error.message}` : String(error);
          }
        }
        values.set(id, props);
        errors.set(id, failed);
      }
    }),
  );
  const plan = prepared.plan;
  names = [...plan.nodes.values()].filter((n) => n.id !== PROBE_ID).map((n) => [n.id, [...n.all.keys()]]);

  return {
    at(t) {
      values.clear();
      errors.clear();
      const frameState = prepared.evaluate(t);
      const solution = prepared.layoutAt(t) as (LayoutSolution & { report?: LayoutReport }) | null;

      const nodes: Record<string, NodeState> = {};
      const order: string[] = [];
      const opsById = new Map<string, DrawOp[]>();
      for (const op of frameState.ops) {
        const list = opsById.get(op.id) ?? [];
        list.push(op);
        opsById.set(op.id, list);
      }
      const visit = (node: PlanNode, parent: NodeState | null, parentLocal: number, depth: number): void => {
        if (node.id === PROBE_ID) return;
        const props = values.get(node.id) ?? {};
        const local = applyTimeOps(node.ops, parentLocal);
        const window = node.window;
        const inWindow = window === null || (local >= window[0] && local < window[1]);
        const visible = props.visible === true;
        const opacity = num(props.opacity, 1);
        const own: NodeState['hiddenBy'] = !inWindow
          ? { id: node.id, reason: 'window' }
          : !visible
            ? { id: node.id, reason: 'visible' }
            : opacity <= 0
              ? { id: node.id, reason: 'opacity' }
              : null;
        const hiddenBy = parent?.hiddenBy ?? own;
        const world = multiply(
          parent === null ? IDENTITY : parent.world,
          localMatrix({
            x: num(props.x, 0),
            y: num(props.y, 0),
            rotation: num(props.rotation, 0),
            scale: num(props.scale, 1),
            scaleX: num(props.scaleX, 1),
            scaleY: num(props.scaleY, 1),
            skewX: num(props.skewX, 0),
            skewY: num(props.skewY, 0),
            originX: num(props.originX, 0),
            originY: num(props.originY, 0),
          }),
        );
        const ops = opsById.get(node.id) ?? [];
        const state: NodeState = {
          id: node.id,
          type: node.type.type,
          parent: node.parent === null ? null : node.parent.id,
          children: node.children.filter((c) => c.id !== PROBE_ID).map((c) => c.id),
          depth,
          local,
          window: window === null ? null : [window[0], window[1]],
          inWindow,
          visible,
          opacity,
          shown: hiddenBy === null,
          hiddenBy,
          effectiveOpacity: (parent?.effectiveOpacity ?? 1) * opacity,
          world,
          position: [world[4], world[5]],
          props,
          errors: errors.get(node.id) ?? {},
          layoutSet: Object.keys(solution?.values.get(node.id) ?? {}),
          ops: ops.length,
          box: ops.map(aabb).find((b) => b !== null) ?? null,
        };
        nodes[node.id] = state;
        order.push(node.id);
        for (const child of node.children) visit(child, state, local, depth + 1);
      };
      visit(plan.root, null, t, 0);
      return {
        id: ir.id,
        t,
        frame: frameState.frame,
        duration: plan.duration,
        width: ir.width,
        height: ir.height,
        fps: plan.fps,
        theme: ir.theme?.id ?? null,
        root: ir.root,
        order,
        nodes,
        layout: solution?.report ?? null,
        opCount: frameState.ops.length,
        frameState,
      };
    },
  };
}

/** Evaluate the scene at time `t` (seconds) and collect the resolved state of every node. */
export function resolveSceneState(ir: Composition, t: number): SceneState {
  return createInspector(ir).at(t);
}
