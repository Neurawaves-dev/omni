/**
 * The collision pass (design 7): shown nodes flagged `avoid` are tested for
 * box overlap; each overlapping pair gets a separation along its minimum
 * translation vector (the shorter overlap, away from the other's center),
 * added to the solver at the AVOID strength, for up to 8 passes. What still
 * overlaps is returned for the report. Ancestor and descendant pairs never
 * count: a node always overlaps its container.
 */
import { AVOID, type BoxExpr, bottom, le, right, type Solver } from './constraints.ts';
import { isAncestor, type LayoutModel, type LNode } from './model.ts';
import type { Box, Overlap } from './report.ts';

const EPS = 0.01;
const PASSES = 8;

/** What the pass needs of a solved frame. */
export type CollisionFrame = {
  readonly model: LayoutModel;
  readonly solver: Solver;
  shown(l: LNode): boolean;
  box(l: LNode): BoxExpr;
  boxes(): Map<LNode, Box>;
};

type Hit = { a: LNode; b: LNode; ox: number; oy: number };

export function collide(frame: CollisionFrame): Overlap[] {
  const avoiders = frame.model.nodes.filter((l) => l.role !== 'target' && l.spec.avoid !== null && frame.shown(l));
  const related = (a: LNode, b: LNode) => isAncestor(a.plan, b.plan) || isAncestor(b.plan, a.plan);
  const gapOf = (a: LNode, b: LNode) => Math.max(a.spec.avoid as number, b.spec.avoid as number);
  const overlaps = (boxes: Map<LNode, Box>, inflate: boolean): Hit[] => {
    const out: Hit[] = [];
    for (let i = 0; i < avoiders.length; i++) {
      for (let j = i + 1; j < avoiders.length; j++) {
        const a = avoiders[i] as LNode;
        const b = avoiders[j] as LNode;
        if (related(a, b)) continue;
        const gap = inflate ? gapOf(a, b) : 0;
        const p = boxes.get(a) as Box;
        const q = boxes.get(b) as Box;
        const ox = Math.min(p.x + p.width, q.x + q.width) - Math.max(p.x, q.x) + gap;
        const oy = Math.min(p.y + p.height, q.y + q.height) - Math.max(p.y, q.y) + gap;
        if (ox > EPS && oy > EPS) out.push({ a, b, ox, oy });
      }
    }
    return out;
  };
  const separated = new Set<string>();
  for (let pass = 0; pass < PASSES; pass++) {
    const current = frame.boxes();
    let added = false;
    for (const { a, b, ox, oy } of overlaps(current, true)) {
      const key = `${a.index}:${b.index}`;
      if (separated.has(key)) continue;
      separated.add(key);
      added = true;
      const gap = gapOf(a, b);
      const pa = frame.box(a);
      const pb = frame.box(b);
      const ba = current.get(a) as Box;
      const bb = current.get(b) as Box;
      if (ox <= oy) {
        const [first, second] = ba.x + ba.width / 2 <= bb.x + bb.width / 2 ? [pa, pb] : [pb, pa];
        frame.solver.add([le(right(first).plus(gap), second.left, AVOID)]);
      } else {
        const [first, second] = ba.y + ba.height / 2 <= bb.y + bb.height / 2 ? [pa, pb] : [pb, pa];
        frame.solver.add([le(bottom(first).plus(gap), second.top, AVOID)]);
      }
    }
    if (!added) break;
    frame.solver.update();
  }
  return overlaps(frame.boxes(), false).map(({ a, b, ox, oy }) => ({ a: a.id, b: b.id, area: ox * oy }));
}
