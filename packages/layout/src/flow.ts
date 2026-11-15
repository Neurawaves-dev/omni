/**
 * Containers through Yoga. A container at the top of a flow (its root) is
 * laid out as one Yoga tree: rows and columns map to flexbox nodes, a grid
 * to a column of rows of equal cells, and leaves get measure functions from
 * their sizers (text wraps at the width Yoga offers). A stack is laid out
 * here directly: every child in one cell, the stack as large as the largest
 * child; a stack inside a Yoga tree is a measured leaf whose children are
 * placed after the tree is solved. Yoga rounding is off, so sizes are exact.
 */

import type { Node as YogaNode } from 'yoga-layout';
import Yoga, { Align, Direction, Edge, FlexDirection, Gutter, Justify, MeasureMode, Wrap } from 'yoga-layout';
import type { LNode } from './model.ts';
import type { MeasureMode as Mode, Size } from './sizers.ts';
import type { NodeSnap, Snapshot } from './snapshot.ts';

const config = Yoga.Config.create();
config.setPointScaleFactor(0);
config.setUseWebDefaults(false);

/** A box relative to the top-left corner of the flow root's box. */
export type FlowBox = { x: number; y: number; width: number; height: number };

export type FlowResult = { width: number; height: number; boxes: Map<LNode, FlowBox> };

export type Constraint = { width: number; widthMode: Mode; height: number; heightMode: Mode };

export const NONE: Constraint = { width: Number.NaN, widthMode: 'none', height: Number.NaN, heightMode: 'none' };

type Tree = { y: YogaNode; l: LNode | null; kids: Tree[] };

const ALIGN = { start: Align.FlexStart, center: Align.Center, end: Align.FlexEnd, stretch: Align.Stretch } as const;
const JUSTIFY = {
  start: Justify.FlexStart,
  center: Justify.Center,
  end: Justify.FlexEnd,
  between: Justify.SpaceBetween,
  around: Justify.SpaceAround,
  evenly: Justify.SpaceEvenly,
} as const;

const modeOf = (m: MeasureMode): Mode =>
  m === MeasureMode.Exactly ? 'exact' : m === MeasureMode.AtMost ? 'atMost' : 'none';
const opt = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);
const pad = (flow: Readonly<Record<string, unknown>>): [number, number, number, number] =>
  flow.padding as [number, number, number, number];

export class Flow {
  readonly #snap: Snapshot;

  constructor(snap: Snapshot) {
    this.#snap = snap;
  }

  #node(l: LNode): NodeSnap {
    return this.#snap.nodes[l.index] as NodeSnap;
  }

  /** Lay out a container and everything it places, within a constraint. */
  layout(root: LNode, c: Constraint): FlowResult {
    if (root.container === 'stack') return this.#stack(root, c);
    const tree = this.#build(root, true);
    try {
      const y = tree.y;
      const flow = this.#node(root).flow as Readonly<Record<string, unknown>>;
      // A constraint from outside applies only to sizes the container leaves out.
      if (opt(flow.width) === undefined) {
        if (c.widthMode === 'exact') {
          y.setWidth(c.width);
          y.setMinWidth(c.width);
          y.setMaxWidth(c.width);
        } else if (c.widthMode === 'atMost') {
          y.setMaxWidth(Math.min(opt(flow.maxWidth) ?? Number.POSITIVE_INFINITY, c.width));
        }
      }
      if (opt(flow.height) === undefined) {
        if (c.heightMode === 'exact') {
          y.setHeight(c.height);
          y.setMinHeight(c.height);
          y.setMaxHeight(c.height);
        } else if (c.heightMode === 'atMost') {
          y.setMaxHeight(Math.min(opt(flow.maxHeight) ?? Number.POSITIVE_INFINITY, c.height));
        }
      }
      y.calculateLayout(undefined, undefined, Direction.LTR);
      const boxes = new Map<LNode, FlowBox>();
      this.#collect(tree, 0, 0, boxes, true);
      return { width: y.getComputedWidth(), height: y.getComputedHeight(), boxes };
    } finally {
      this.#free(tree);
    }
  }

  #free(tree: Tree): void {
    for (const kid of tree.kids) this.#free(kid);
    if (tree.l !== null && tree.l.container === null) tree.y.unsetMeasureFunc();
    if (tree.l?.container === 'stack') tree.y.unsetMeasureFunc();
    tree.y.free();
  }

  #collect(tree: Tree, ox: number, oy: number, boxes: Map<LNode, FlowBox>, isRoot: boolean): void {
    const y = tree.y;
    const x0 = isRoot ? 0 : ox + y.getComputedLeft();
    const y0 = isRoot ? 0 : oy + y.getComputedTop();
    const width = y.getComputedWidth();
    const height = y.getComputedHeight();
    if (tree.l !== null && !isRoot) boxes.set(tree.l, { x: x0, y: y0, width, height });
    if (tree.l?.container === 'stack' && !isRoot) {
      const inner = this.#stack(tree.l, { width, widthMode: 'exact', height, heightMode: 'exact' });
      for (const [l, b] of inner.boxes) boxes.set(l, { ...b, x: b.x + x0, y: b.y + y0 });
      return;
    }
    for (const kid of tree.kids) this.#collect(kid, x0, y0, boxes, false);
  }

  /** Box styles shared by every container: padding, size limits, direction. A size it sets itself is fixed. */
  #styleBox(y: YogaNode, flow: Readonly<Record<string, unknown>>): void {
    const [t, r, b, l] = pad(flow);
    y.setPadding(Edge.Top, t);
    y.setPadding(Edge.Right, r);
    y.setPadding(Edge.Bottom, b);
    y.setPadding(Edge.Left, l);
    const w = opt(flow.width);
    const h = opt(flow.height);
    y.setWidth(w ?? 'auto');
    y.setHeight(h ?? 'auto');
    y.setMinWidth(w ?? opt(flow.minWidth));
    y.setMaxWidth(w ?? opt(flow.maxWidth));
    y.setMinHeight(h ?? opt(flow.minHeight));
    y.setMaxHeight(h ?? opt(flow.maxHeight));
    y.setDirection(flow.direction === 'rtl' ? Direction.RTL : Direction.LTR);
  }

  /** Flex item settings from the node's layout spec. */
  #styleItem(y: YogaNode, l: LNode): void {
    const s = l.spec;
    y.setFlexGrow(s.grow ?? 0);
    y.setFlexShrink(s.shrink ?? 1);
    y.setFlexBasis(s.basis ?? 'auto');
    if (s.alignSelf !== null) y.setAlignSelf(ALIGN[s.alignSelf]);
    if (s.margin !== 0) y.setMargin(Edge.All, s.margin);
    if (s.aspect !== null) y.setAspectRatio(s.aspect.ratio);
  }

  #build(l: LNode, isRoot = false): Tree {
    const y = Yoga.Node.create(config);
    const tree: Tree = { y, l, kids: [] };
    const snap = this.#node(l);
    if (l.flowParent !== null && !isRoot) this.#styleItem(y, l);
    if (l.container === null) {
      this.#leaf(y, l, snap);
      return tree;
    }
    const flow = snap.flow as Readonly<Record<string, unknown>>;
    this.#styleBox(y, flow);
    if (l.container === 'stack') {
      // The stack adds its own padding in #stack; Yoga would add it again to a measured leaf.
      for (const edge of [Edge.Top, Edge.Right, Edge.Bottom, Edge.Left]) y.setPadding(edge, 0);
      y.setMeasureFunc((width, wm, height, hm) => {
        const r = this.#stack(l, { width, widthMode: modeOf(wm), height, heightMode: modeOf(hm) });
        return { width: r.width, height: r.height };
      });
      return tree;
    }
    const gap = flow.gap as number;
    if (l.container === 'grid') {
      y.setFlexDirection(FlexDirection.Column);
      y.setAlignItems(Align.Stretch);
      y.setGap(Gutter.Row, gap);
      const columns = Math.max(1, Math.floor(flow.columns as number));
      const align = flow.align as keyof typeof ALIGN;
      const justify = flow.justify as keyof typeof ALIGN;
      for (let start = 0; start < l.children.length; start += columns) {
        const row = Yoga.Node.create(config);
        row.setFlexDirection(FlexDirection.Row);
        row.setAlignItems(Align.Stretch);
        row.setGap(Gutter.Column, gap);
        const rowTree: Tree = { y: row, l: null, kids: [] };
        for (let i = 0; i < columns; i++) {
          const cell = Yoga.Node.create(config);
          cell.setFlexDirection(FlexDirection.Column);
          cell.setFlexGrow(1);
          cell.setFlexShrink(1);
          cell.setFlexBasis(0);
          cell.setMinWidth(0);
          cell.setAlignItems(ALIGN[justify]);
          cell.setJustifyContent(align === 'stretch' ? Justify.FlexStart : JUSTIFY[align]);
          const cellTree: Tree = { y: cell, l: null, kids: [] };
          const child = l.children[start + i];
          if (child !== undefined) {
            const item = this.#build(child);
            if (align === 'stretch' && child.spec.grow === null) item.y.setFlexGrow(1);
            cell.insertChild(item.y, 0);
            cellTree.kids.push(item);
          }
          row.insertChild(cell, i);
          rowTree.kids.push(cellTree);
        }
        y.insertChild(row, tree.kids.length);
        tree.kids.push(rowTree);
      }
      return tree;
    }
    y.setFlexDirection(l.container === 'row' ? FlexDirection.Row : FlexDirection.Column);
    y.setGap(Gutter.All, gap);
    y.setAlignItems(ALIGN[flow.align as keyof typeof ALIGN]);
    y.setJustifyContent(JUSTIFY[flow.justify as keyof typeof JUSTIFY]);
    y.setFlexWrap(flow.wrap === true ? Wrap.Wrap : Wrap.NoWrap);
    for (const child of l.children) {
      const kid = this.#build(child);
      y.insertChild(kid.y, tree.kids.length);
      tree.kids.push(kid);
    }
    return tree;
  }

  #leaf(y: YogaNode, l: LNode, snap: NodeSnap): void {
    const sizer = l.sizer;
    const input = snap.size;
    if (sizer === null || input === null) return;
    const fixed = sizer.fixed(input);
    const natural = sizer.measure(input, Number.NaN, 'none');
    // A size the node sets itself never stretches or shrinks.
    if (fixed.width) {
      y.setWidth(natural.width);
      y.setMinWidth(natural.width);
      y.setMaxWidth(natural.width);
    }
    if (fixed.height) {
      y.setHeight(natural.height);
      y.setMinHeight(natural.height);
      y.setMaxHeight(natural.height);
    }
    y.setMeasureFunc((width, wm) => sizer.measure(input, width, modeOf(wm)));
  }

  /** A leaf's or container's size inside a stack cell. */
  #measure(l: LNode, c: Constraint): { size: Size; inner: FlowResult | null } {
    if (l.container !== null) {
      const inner = this.layout(l, c);
      return { size: { width: inner.width, height: inner.height }, inner };
    }
    const input = this.#node(l).size;
    if (l.sizer === null || input === null) return { size: { width: 0, height: 0 }, inner: null };
    const fixed = l.sizer.fixed(input);
    const natural = l.sizer.measure(input, Number.NaN, 'none');
    let width = fixed.width ? natural.width : l.sizer.measure(input, c.width, c.widthMode).width;
    if (!fixed.width && c.widthMode === 'exact') width = c.width;
    let height = fixed.height ? natural.height : l.sizer.measure(input, width, 'exact').height;
    if (l.spec.aspect !== null && !fixed.height) height = width / l.spec.aspect.ratio;
    if (!fixed.height && c.heightMode === 'exact') height = c.height;
    return { size: { width, height }, inner: null };
  }

  #stack(l: LNode, c: Constraint): FlowResult {
    const flow = this.#node(l).flow as Readonly<Record<string, unknown>>;
    const [pt, pr, pb, pl] = pad(flow);
    const clamp = (v: number, lo: unknown, hi: unknown) =>
      Math.max(opt(lo) ?? 0, Math.min(opt(hi) ?? Number.POSITIVE_INFINITY, v));
    const ownW = opt(flow.width) ?? (c.widthMode === 'exact' ? c.width : undefined);
    const ownH = opt(flow.height) ?? (c.heightMode === 'exact' ? c.height : undefined);
    const limitW = ownW ?? (c.widthMode === 'atMost' ? c.width : undefined);
    const limitH = ownH ?? (c.heightMode === 'atMost' ? c.height : undefined);
    const justify = flow.justify as 'start' | 'center' | 'end' | 'stretch';
    const align = flow.align as 'start' | 'center' | 'end' | 'stretch';
    const cellC = (w: number | undefined, h: number | undefined, m: number): Constraint => ({
      width: w === undefined ? Number.NaN : Math.max(0, w - pl - pr - 2 * m),
      widthMode: w === undefined ? 'none' : ownW !== undefined && justify === 'stretch' ? 'exact' : 'atMost',
      height: h === undefined ? Number.NaN : Math.max(0, h - pt - pb - 2 * m),
      heightMode: h === undefined ? 'none' : ownH !== undefined && align === 'stretch' ? 'exact' : 'atMost',
    });
    let maxW = 0;
    let maxH = 0;
    for (const child of l.children) {
      const m = child.spec.margin;
      const { size } = this.#measure(child, cellC(limitW, limitH, m));
      maxW = Math.max(maxW, size.width + 2 * m);
      maxH = Math.max(maxH, size.height + 2 * m);
    }
    const width = clamp(ownW ?? maxW + pl + pr, flow.minWidth, flow.maxWidth);
    const height = clamp(ownH ?? maxH + pt + pb, flow.minHeight, flow.maxHeight);
    const iw = Math.max(0, width - pl - pr);
    const ih = Math.max(0, height - pt - pb);
    const rtl = flow.direction === 'rtl';
    const boxes = new Map<LNode, FlowBox>();
    for (const child of l.children) {
      const m = child.spec.margin;
      const cw = Math.max(0, iw - 2 * m);
      const ch = Math.max(0, ih - 2 * m);
      const c2: Constraint = {
        width: cw,
        widthMode: justify === 'stretch' ? 'exact' : 'atMost',
        height: ch,
        heightMode: align === 'stretch' ? 'exact' : 'atMost',
      };
      const { size, inner } = this.#measure(child, c2);
      const place = (edge: string, free: number, flip: boolean): number => {
        const e = flip ? (edge === 'start' ? 'end' : edge === 'end' ? 'start' : edge) : edge;
        return e === 'center' ? free / 2 : e === 'end' ? free : 0;
      };
      const x = pl + m + place(justify, cw - size.width, rtl);
      const y = pt + m + place(align, ch - size.height, false);
      boxes.set(child, { x, y, width: size.width, height: size.height });
      if (inner !== null) for (const [n, b] of inner.boxes) boxes.set(n, { ...b, x: b.x + x, y: b.y + y });
    }
    return { width, height, boxes };
  }
}
