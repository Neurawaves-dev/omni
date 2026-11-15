/**
 * One frame of layout, from a snapshot to prop values and a report:
 * 1. Yoga sizes every flow root and places what it contains; sizers give
 *    the natural sizes of free leaves.
 * 2. kiwi solves the free nodes: fixed sizes and raw positions, then the
 *    relations (a required one that cannot hold is reported and applied as
 *    strong), natural sizes, and default centering.
 * 3. Safe nodes are constrained into the safe zone; nodes it moved are
 *    reported as clamped, nodes that cannot fit as outside.
 * 4. Text and containers whose width (or container height) changed are
 *    re-measured and the frame solved again, up to 4 rounds.
 * 5. The collision pass separates overlapping avoid nodes along their
 *    minimum translation vector, up to 8 passes; what still overlaps is
 *    reported.
 */
import type { LayoutValues, PlanNode, Rect } from '@omni/core';
import type * as kiwi from 'kiwi.js';
import {
  AVOID,
  type BoxExpr,
  bottom,
  centerX,
  centerY,
  constBox,
  DEFAULT,
  type Expr,
  eq,
  expr,
  insideConstraints,
  le,
  relationConstraints,
  right,
  SAFE_SOFT,
  SIZE,
  Solver,
  STRENGTH,
  TEXT_HEIGHT,
  variable,
} from './constraints.ts';
import { Flow, type FlowResult, NONE } from './flow.ts';
import { isAncestor, type LayoutModel, type LNode } from './model.ts';
import { type Box, type Clamped, type LayoutReport, type Overlap, reportIssues, type Unsatisfiable } from './report.ts';
import type { NodeSnap, Snapshot } from './snapshot.ts';

export type FrameLayout = { values: LayoutValues; report: LayoutReport };

const EPS = 0.01;
const ROUNDS = 4;
const PASSES = 8;

type Vars = { L: kiwi.Variable; T: kiwi.Variable; W: kiwi.Variable; H: kiwi.Variable };

/** Sizes of a free node across rounds. */
type State = {
  prefW: number;
  prefH: number;
  usedW: number;
  usedH: number;
  fixedW: boolean;
  fixedH: boolean;
  flow: FlowResult | null;
  /** Text and containers change their natural height with their width. */
  remeasure: boolean;
};

function isFixed(l: LNode, s: NodeSnap): { width: boolean; height: boolean } {
  if (l.container !== null) {
    const f = s.flow as Readonly<Record<string, unknown>>;
    return { width: typeof f.width === 'number', height: typeof f.height === 'number' };
  }
  if (l.sizer === null || s.size === null) return { width: true, height: true };
  return l.sizer.fixed(s.size);
}

function anchorOf(l: LNode, s: NodeSnap): [number, number] {
  if (l.container !== null || l.sizer === null || s.size === null) return [0.5, 0.5];
  return l.sizer.anchor(s.size);
}

class Frame {
  readonly model: LayoutModel;
  readonly snap: Snapshot;
  readonly flow: Flow;
  readonly states = new Map<LNode, State>();
  vars = new Map<LNode, Vars>();
  solver = new Solver();
  unsat: Unsatisfiable[] = [];

  constructor(model: LayoutModel, snap: Snapshot) {
    this.model = model;
    this.snap = snap;
    this.flow = new Flow(snap);
    for (const l of model.free) this.states.set(l, this.#initial(l));
  }

  s(l: LNode): NodeSnap {
    return this.snap.nodes[l.index] as NodeSnap;
  }

  #initial(l: LNode): State {
    const s = this.s(l);
    const fixed = isFixed(l, s);
    if (l.container !== null) {
      const flow = this.flow.layout(l, { ...NONE, width: this.model.width, widthMode: 'atMost' });
      return {
        prefW: flow.width,
        prefH: flow.height,
        usedW: flow.width,
        usedH: flow.height,
        fixedW: fixed.width,
        fixedH: fixed.height,
        flow,
        remeasure: true,
      };
    }
    const size = l.sizer !== null && s.size !== null ? l.sizer.measure(s.size, this.model.width, 'atMost') : null;
    const w = size?.width ?? 0;
    const h = size?.height ?? 0;
    return {
      prefW: w,
      prefH: h,
      usedW: w,
      usedH: h,
      fixedW: fixed.width,
      fixedH: fixed.height,
      flow: null,
      remeasure: l.plan.type.type === 'text' && !fixed.width,
    };
  }

  /** The box of a model node as expressions of this round's variables. */
  box(l: LNode): BoxExpr {
    if (l.role === 'free') {
      const v = this.vars.get(l) as Vars;
      return { left: expr(v.L), top: expr(v.T), width: expr(v.W), height: expr(v.H) };
    }
    if (l.role === 'flow') {
      const root = this.box(l.root);
      const b = this.states.get(l.root)?.flow?.boxes.get(l) ?? { x: 0, y: 0, width: 0, height: 0 };
      return { left: root.left.plus(b.x), top: root.top.plus(b.y), width: expr(b.width), height: expr(b.height) };
    }
    const s = this.s(l);
    const size = l.sizer !== null && s.size !== null ? l.sizer.measure(s.size, Number.NaN, 'none') : null;
    const w = size?.width ?? 0;
    const h = size?.height ?? 0;
    const [ax, ay] = anchorOf(l, s);
    const [ox, oy] = this.origin(l.plan);
    return { left: ox.minus(ax * w), top: oy.minus(ay * h), width: expr(w), height: expr(h) };
  }

  /** A plan node's local origin in canvas space, as expressions. */
  origin(p: PlanNode | null): [Expr, Expr] {
    if (p === null) return [expr(0), expr(0)];
    const l = this.model.byId.get(p.id);
    if (l !== undefined && l.role !== 'target') {
      const b = this.box(l);
      const [ax, ay] = anchorOf(l, this.s(l));
      return [b.left.plus(b.width.multiply(ax)), b.top.plus(b.height.multiply(ay))];
    }
    const [px, py] = this.origin(p.parent);
    const [x, y] = this.snap.chain.get(p) ?? [0, 0];
    return [px.plus(x), py.plus(y)];
  }

  target(l: LNode, to: string): BoxExpr {
    if (to === 'frame') return constBox({ x: 0, y: 0, width: this.model.width, height: this.model.height });
    if (to === 'safe') return constBox(this.model.safe);
    if (to === 'parent') {
      const parent = l.plan.parent;
      const lp = parent === null ? undefined : this.model.byId.get(parent.id);
      return lp === undefined ? this.target(l, 'frame') : this.box(lp);
    }
    return this.box(this.model.byId.get(to) as LNode);
  }

  /** Build and solve one round: everything but the collision pass. Returns boxes before the safe zone applied. */
  round(): Map<LNode, Box> {
    this.solver = new Solver();
    this.unsat = [];
    this.vars = new Map();
    for (const l of this.model.free) {
      this.vars.set(l, {
        L: variable(`${l.id}.L`),
        T: variable(`${l.id}.T`),
        W: variable(`${l.id}.W`),
        H: variable(`${l.id}.H`),
      });
    }
    const req = STRENGTH.required;
    for (const l of this.model.free) {
      const st = this.states.get(l) as State;
      const b = this.box(l);
      const group: kiwi.Constraint[] = [le(expr(0), b.width, req), le(expr(0), b.height, req)];
      if (st.fixedW) group.push(eq(b.width, expr(st.prefW), req));
      if (st.fixedH) group.push(eq(b.height, expr(st.prefH), req));
      const [ox, oy] = this.origin(l.plan);
      const [px, py] = this.origin(l.plan.parent);
      const s = this.s(l);
      if (l.ownX) group.push(eq(ox, px.plus(s.x), req));
      if (l.ownY) group.push(eq(oy, py.plus(s.y), req));
      this.solver.add(group);
    }
    for (const l of this.model.free) {
      const a = this.box(l);
      for (const r of l.spec.relations) {
        const cs = relationConstraints(r, a, this.target(l, r.to), STRENGTH[r.strength]);
        if (!this.solver.add(cs)) {
          this.unsat.push({ node: l.id, relation: r.kind, target: r.to, strength: r.strength, path: r.path });
          this.solver.add(relationConstraints(r, a, this.target(l, r.to), STRENGTH.strong));
        }
      }
      const aspect = l.spec.aspect;
      if (aspect !== null) {
        const c = [eq(a.width, a.height.multiply(aspect.ratio), STRENGTH[aspect.strength])];
        if (!this.solver.add(c)) {
          this.unsat.push({
            node: l.id,
            relation: 'aspect',
            target: null,
            strength: aspect.strength,
            path: aspect.path,
          });
          this.solver.add([eq(a.width, a.height.multiply(aspect.ratio), STRENGTH.strong)]);
        }
      }
    }
    for (const l of this.model.free) {
      const st = this.states.get(l) as State;
      const a = this.box(l);
      const keepW = l.spec.aspect === null || !(st.fixedH && !st.fixedW);
      const keepH = l.spec.aspect === null || (st.fixedH && !st.fixedW);
      if (!st.fixedW && keepW) this.solver.add([eq(a.width, expr(st.prefW), SIZE)]);
      const textual = l.container === null && l.plan.type.type === 'text';
      if (!st.fixedH && keepH) this.solver.add([eq(a.height, expr(st.prefH), textual ? TEXT_HEIGHT : SIZE)]);
      const parent = l.plan.parent;
      const lp = parent === null ? undefined : this.model.byId.get(parent.id);
      const ref = lp !== undefined && lp.role !== 'target' ? this.box(lp) : this.target(l, 'frame');
      if (!l.ownX) this.solver.add([eq(centerX(a), centerX(ref), DEFAULT)]);
      if (!l.ownY) this.solver.add([eq(centerY(a), centerY(ref), DEFAULT)]);
    }
    this.solver.update();
    return this.boxes();
  }

  /** Constrain safe nodes into the safe zone. */
  safe(before: Map<LNode, Box>): { clamped: Clamped[]; outside: Set<LNode> } {
    const outside = new Set<LNode>();
    const zone = constBox(this.model.safe);
    const safeNodes = this.model.nodes.filter((l) => l.role !== 'target' && l.spec.safe);
    for (const l of safeNodes) {
      const b = this.box(l);
      if (!this.solver.add(insideConstraints(b, zone, 0, STRENGTH.required))) {
        outside.add(l);
        this.solver.add(insideConstraints(b, zone, 0, SAFE_SOFT));
      }
    }
    this.solver.update();
    const after = this.boxes();
    const clamped: Clamped[] = [];
    for (const l of safeNodes) {
      const from = before.get(l) as Box;
      const to = after.get(l) as Box;
      const moved = ['x', 'y', 'width', 'height'].some(
        (k) =>
          Math.abs(((from as Record<string, number>)[k] as number) - ((to as Record<string, number>)[k] as number)) >
          EPS,
      );
      if (moved && !outside.has(l)) clamped.push({ node: l.id, from, to });
    }
    return { clamped, outside };
  }

  /** Re-measure text and containers whose solved size differs from the size they were measured at. */
  remeasure(): boolean {
    let changed = false;
    const boxes = this.boxes();
    for (const l of this.model.free) {
      const st = this.states.get(l) as State;
      if (!st.remeasure) continue;
      const b = boxes.get(l) as Box;
      const dw = Math.abs(b.width - st.usedW) > EPS;
      const dh = l.container !== null && Math.abs(b.height - st.usedH) > EPS;
      if (!dw && !dh) continue;
      changed = true;
      st.usedW = b.width;
      st.usedH = b.height;
      if (l.container !== null) {
        const natural = this.flow.layout(l, { ...NONE, width: b.width, widthMode: 'exact' });
        st.prefH = natural.height;
        st.flow =
          Math.abs(natural.height - b.height) <= EPS
            ? natural
            : this.flow.layout(l, { width: b.width, widthMode: 'exact', height: b.height, heightMode: 'exact' });
      } else {
        const s = this.s(l);
        if (l.sizer !== null && s.size !== null) st.prefH = l.sizer.measure(s.size, b.width, 'exact').height;
      }
    }
    return changed;
  }

  /** Separate overlapping avoid nodes along their minimum translation vector. */
  collide(): Overlap[] {
    const avoiders = this.model.nodes.filter((l) => l.role !== 'target' && l.spec.avoid !== null && this.s(l).shown);
    const related = (a: LNode, b: LNode) => isAncestor(a.plan, b.plan) || isAncestor(b.plan, a.plan);
    const separated = new Set<string>();
    const overlaps = (boxes: Map<LNode, Box>, inflate: boolean) => {
      const out: { a: LNode; b: LNode; ox: number; oy: number }[] = [];
      for (let i = 0; i < avoiders.length; i++) {
        for (let j = i + 1; j < avoiders.length; j++) {
          const a = avoiders[i] as LNode;
          const b = avoiders[j] as LNode;
          if (related(a, b)) continue;
          const gap = inflate ? Math.max(a.spec.avoid as number, b.spec.avoid as number) : 0;
          const p = boxes.get(a) as Box;
          const q = boxes.get(b) as Box;
          const ox = Math.min(p.x + p.width, q.x + q.width) - Math.max(p.x, q.x) + gap;
          const oy = Math.min(p.y + p.height, q.y + q.height) - Math.max(p.y, q.y) + gap;
          if (ox > EPS && oy > EPS) out.push({ a, b, ox, oy });
        }
      }
      return out;
    };
    for (let pass = 0; pass < PASSES; pass++) {
      const current = this.boxes();
      const found = overlaps(current, true);
      let added = false;
      for (const { a, b, ox, oy } of found) {
        const key = `${a.index}:${b.index}`;
        if (separated.has(key)) continue;
        separated.add(key);
        added = true;
        const gap = Math.max(a.spec.avoid as number, b.spec.avoid as number);
        const pa = this.box(a);
        const pb = this.box(b);
        const ba = current.get(a) as Box;
        const bb = current.get(b) as Box;
        if (ox <= oy) {
          const [first, second] = ba.x + ba.width / 2 <= bb.x + bb.width / 2 ? [pa, pb] : [pb, pa];
          this.solver.add([le(right(first).plus(gap), second.left, AVOID)]);
        } else {
          const [first, second] = ba.y + ba.height / 2 <= bb.y + bb.height / 2 ? [pa, pb] : [pb, pa];
          this.solver.add([le(bottom(first).plus(gap), second.top, AVOID)]);
        }
      }
      if (!added) break;
      this.solver.update();
    }
    return overlaps(this.boxes(), false).map(({ a, b, ox, oy }) => ({ a: a.id, b: b.id, area: ox * oy }));
  }

  /** Current boxes of every model node, as numbers. */
  boxes(): Map<LNode, Box> {
    const out = new Map<LNode, Box>();
    for (const l of this.model.nodes) {
      const b = this.box(l);
      out.set(l, { x: b.left.value(), y: b.top.value(), width: b.width.value(), height: b.height.value() });
    }
    return out;
  }
}

/** Solve one frame. Pure: the result depends only on the model and the snapshot. */
export function solveFrame(model: LayoutModel, snap: Snapshot): FrameLayout {
  const frame = new Frame(model, snap);
  let safe = { clamped: [] as Clamped[], outside: new Set<LNode>() };
  let unstable = true;
  for (let round = 0; round < ROUNDS; round++) {
    const before = frame.round();
    safe = frame.safe(before);
    if (!frame.remeasure()) {
      unstable = false;
      break;
    }
  }
  if (unstable) {
    // Solve once more with the last measurements, so values and boxes agree.
    safe = frame.safe(frame.round());
  }
  const overlaps = frame.collide();
  const boxes = frame.boxes();
  const values = new Map<string, Record<string, number>>();
  const origins = new Map<PlanNode, [number, number]>();
  const originOf = (p: PlanNode | null): [number, number] => {
    if (p === null) return [0, 0];
    const known = origins.get(p);
    if (known !== undefined) return known;
    const [ox, oy] = frame.origin(p);
    const xy: [number, number] = [ox.value(), oy.value()];
    origins.set(p, xy);
    return xy;
  };
  for (const l of model.nodes) {
    if (l.role === 'target') continue;
    const out: Record<string, number> = {};
    const [ox, oy] = originOf(l.plan);
    const [px, py] = originOf(l.plan.parent);
    if (!l.ownX) out.x = ox - px;
    if (!l.ownY) out.y = oy - py;
    const box = boxes.get(l) as Box;
    const s = frame.s(l);
    const sizes =
      l.container !== null
        ? { width: box.width, height: box.height }
        : l.sizer !== null && s.size !== null
          ? l.sizer.output(s.size, box)
          : {};
    for (const name of l.sizeProps) {
      const v = (sizes as Record<string, number>)[name];
      if (v !== undefined) out[name] = v;
    }
    if (Object.keys(out).length > 0) values.set(l.id, out);
  }
  const boxRecord: Record<string, Rect> = {};
  for (const [l, b] of boxes) boxRecord[l.id] = b;
  const partial = {
    t: snap.t,
    frame: snap.frame,
    safeZone: { ...model.safe },
    boxes: boxRecord,
    overlaps,
    clamped: safe.clamped,
    outside: [...safe.outside].map((l) => ({ node: l.id, box: boxes.get(l) as Box })),
    unsatisfiable: frame.unsat,
    unstable,
  };
  return { values, report: { ...partial, issues: reportIssues(partial, model.plan.root.id) } };
}
