/**
 * Label placement: each label has candidate positions around its anchor, in
 * order of preference, and takes the one whose box overlaps the least ink:
 * strokes (as line segments), dots, labels placed before it and the area
 * outside the drawing's extent. Labels are placed one after another in
 * element order, so the result is deterministic. Ties keep the earlier
 * candidate.
 */
import type { Vec } from './construct.ts';

export type Box = { x0: number; y0: number; x1: number; y1: number };

export type Obstacles = {
  /** Stroked lines, polylines of curves included, with their stroke widths. */
  segments: { a: Vec; b: Vec; width: number }[];
  discs: { c: Vec; r: number }[];
};

export type LabelRequest = {
  width: number;
  height: number;
  /** Candidate centers, most preferred first. */
  candidates: Vec[];
};

export type Placed = {
  center: Vec;
  box: Box;
  /** The overlap score of the chosen candidate (0 when the label touches nothing). */
  score: number;
  /** Which candidate won. */
  choice: number;
};

/** Padding around a label's box when measuring overlap, in pixels. */
export const LABEL_PAD = 3;

const boxAt = (c: Vec, w: number, h: number, pad = 0): Box => ({
  x0: c[0] - w / 2 - pad,
  y0: c[1] - h / 2 - pad,
  x1: c[0] + w / 2 + pad,
  y1: c[1] + h / 2 + pad,
});

export function boxOverlap(a: Box, b: Box): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return w > 0 && h > 0 ? w * h : 0;
}

/** The length of segment ab inside box b (Liang-Barsky clipping). */
export function lengthInside(a: Vec, b: Vec, box: Box): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (
    clip(-dx, a[0] - box.x0) &&
    clip(dx, box.x1 - a[0]) &&
    clip(-dy, a[1] - box.y0) &&
    clip(dy, box.y1 - a[1]) &&
    t1 > t0
  ) {
    return (t1 - t0) * Math.hypot(dx, dy);
  }
  return 0;
}

/** Area of a disc inside a box, approximated by its inscribed square plus a share of the rest (exact enough to rank). */
function discOverlap(c: Vec, r: number, box: Box): number {
  const square = boxOverlap({ x0: c[0] - r, y0: c[1] - r, x1: c[0] + r, y1: c[1] + r }, box);
  return square * (Math.PI / 4);
}

function outside(box: Box, extent: Box): number {
  const area = (box.x1 - box.x0) * (box.y1 - box.y0);
  return area - boxOverlap(box, extent);
}

/** Overlap score of a box against the obstacles and the boxes placed so far. */
export function overlapScore(box: Box, obstacles: Obstacles, placed: readonly Box[], extent: Box | null): number {
  let score = 0;
  for (const s of obstacles.segments) {
    const inside = lengthInside(s.a, s.b, box);
    if (inside > 0) score += inside * Math.max(2, s.width);
  }
  for (const d of obstacles.discs) score += discOverlap(d.c, d.r, box);
  for (const p of placed) score += boxOverlap(box, p);
  if (extent !== null) score += outside(box, extent);
  return score;
}

/** Place labels in order. */
export function placeLabels(
  requests: readonly LabelRequest[],
  obstacles: Obstacles,
  extent: Box | null,
  pad = LABEL_PAD,
): Placed[] {
  const placed: Box[] = [];
  return requests.map((req) => {
    let chosen: Placed = { center: [0, 0], box: boxAt([0, 0], req.width, req.height), score: 0, choice: -1 };
    for (const [choice, c] of req.candidates.entries()) {
      const score = overlapScore(boxAt(c, req.width, req.height, pad), obstacles, placed, extent);
      if (chosen.choice < 0 || score < chosen.score - 1e-9) {
        chosen = { center: c, box: boxAt(c, req.width, req.height), score, choice };
      }
    }
    placed.push(boxAt(chosen.center, req.width, req.height, pad));
    return chosen;
  });
}

/** The center of a w x h box set off from `p` in direction `dir` (unit), its near edge `gap` away. */
export function offsetCenter(p: Vec, dir: Vec, gap: number, w: number, h: number): Vec {
  // The box's support distance along dir: how far its edge reaches from its center in that direction.
  const reach = (Math.abs(dir[0]) * w) / 2 + (Math.abs(dir[1]) * h) / 2;
  return [p[0] + dir[0] * (gap + reach), p[1] + dir[1] * (gap + reach)];
}

/** Unit directions around a circle, starting at `first` (radians) and alternating outward: 0, +45, -45, +90, ... */
export function fanDirections(first: number, count = 8): Vec[] {
  const out: Vec[] = [];
  const step = (2 * Math.PI) / count;
  for (let i = 0; i < count; i++) {
    const k = Math.ceil(i / 2) * (i % 2 === 1 ? 1 : -1);
    const a = first + k * step;
    out.push([Math.cos(a), Math.sin(a)]);
  }
  return out;
}
