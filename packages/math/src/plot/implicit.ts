/**
 * Implicit curves F(x, y) = 0 by marching squares: F is sampled on a grid of
 * cells over the plot box, each cell's corner signs pick which edges the curve
 * crosses (saddles are settled by the cell's center value), crossings are
 * placed by linear interpolation along the edge, and the segments are chained
 * into polylines (closed when they loop), in a fixed order.
 */
import type { Vec } from './frame.ts';

export type ImplicitOptions = {
  /** Cells across the box (default 120); rows follow the aspect ratio. */
  resolution?: number;
};

export type Contours = { lines: Vec[][]; closed: boolean[] };

/**
 * Trace F = 0 over the box [x0, y0, x1, y1] (local pixels). `f` takes local pixels and returns F's value there
 * (NaN where F is undefined: those cells are skipped).
 */
export function marchingSquares(
  f: (px: number, py: number) => number,
  box: [number, number, number, number],
  options: ImplicitOptions = {},
): Contours {
  const [x0, y0, x1, y1] = box;
  const w = x1 - x0;
  const h = y1 - y0;
  const nx = Math.max(2, Math.floor(options.resolution ?? 120));
  const ny = Math.max(2, Math.round((nx * h) / w));
  const dx = w / nx;
  const dy = h / ny;
  const values = new Float64Array((nx + 1) * (ny + 1));
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) values[j * (nx + 1) + i] = f(x0 + i * dx, y0 + j * dy);
  }
  const v = (i: number, j: number): number => values[j * (nx + 1) + i] as number;
  // Edge ids: horizontal edge (i, j) from corner (i, j) to (i + 1, j) is 2 * (j * (nx + 1) + i); vertical is that + 1.
  const hEdge = (i: number, j: number): number => 2 * (j * (nx + 1) + i);
  const vEdge = (i: number, j: number): number => 2 * (j * (nx + 1) + i) + 1;
  const points = new Map<number, Vec>();
  const cross = (edge: number, ax: number, ay: number, va: number, bx: number, by: number, vb: number): number => {
    if (!points.has(edge)) {
      const t = va === vb ? 0.5 : va / (va - vb);
      points.set(edge, [ax + (bx - ax) * t, ay + (by - ay) * t]);
    }
    return edge;
  };
  const links = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    if (a === b) return;
    for (const [p, q] of [
      [a, b],
      [b, a],
    ] as const) {
      const list = links.get(p);
      if (list === undefined) links.set(p, [q]);
      else list.push(q);
    }
  };
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = v(i, j);
      const b = v(i + 1, j);
      const c = v(i + 1, j + 1);
      const d = v(i, j + 1);
      if (![a, b, c, d].every(Number.isFinite)) continue;
      const px = x0 + i * dx;
      const py = y0 + j * dy;
      const code = (a > 0 ? 8 : 0) | (b > 0 ? 4 : 0) | (c > 0 ? 2 : 0) | (d > 0 ? 1 : 0);
      if (code === 0 || code === 15) continue;
      const top = () => cross(hEdge(i, j), px, py, a, px + dx, py, b);
      const right = () => cross(vEdge(i + 1, j), px + dx, py, b, px + dx, py + dy, c);
      const bottom = () => cross(hEdge(i, j + 1), px, py + dy, d, px + dx, py + dy, c);
      const left = () => cross(vEdge(i, j), px, py, a, px, py + dy, d);
      switch (code) {
        case 1:
        case 14:
          link(left(), bottom());
          break;
        case 2:
        case 13:
          link(bottom(), right());
          break;
        case 3:
        case 12:
          link(left(), right());
          break;
        case 4:
        case 11:
          link(top(), right());
          break;
        case 6:
        case 9:
          link(top(), bottom());
          break;
        case 7:
        case 8:
          link(left(), top());
          break;
        case 5:
        case 10: {
          // Saddle: the center value says which pair of opposite corners is cut off on its own.
          const center = (a + b + c + d) / 4;
          if (center > 0 === (code === 5)) {
            link(left(), top());
            link(bottom(), right());
          } else {
            link(top(), right());
            link(left(), bottom());
          }
          break;
        }
      }
    }
  }
  const visited = new Set<number>();
  const lines: Vec[][] = [];
  const closed: boolean[] = [];
  const walk = (start: number): void => {
    const chain = [start];
    visited.add(start);
    let prev = -1;
    let cur = start;
    while (true) {
      const next = (links.get(cur) ?? []).find((n) => n !== prev && !visited.has(n));
      if (next === undefined) break;
      visited.add(next);
      chain.push(next);
      prev = cur;
      cur = next;
    }
    const isLoop = chain.length > 2 && (links.get(cur) ?? []).includes(start);
    const pts = chain.map((e) => points.get(e) as Vec);
    if (isLoop) pts.push(points.get(start) as Vec);
    if (pts.length > 1) {
      lines.push(pts);
      closed.push(isLoop);
    }
  };
  const ids = [...links.keys()].sort((p, q) => p - q);
  // Open chains start at an end; loops at their lowest edge.
  for (const id of ids) if (!visited.has(id) && (links.get(id) ?? []).length === 1) walk(id);
  for (const id of ids) if (!visited.has(id)) walk(id);
  return { lines, closed };
}
