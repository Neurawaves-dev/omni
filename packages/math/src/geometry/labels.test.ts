import { describe, expect, it } from 'vitest';
import '../index.ts';
import type { Element } from './construct.ts';
import { type Box, boxOverlap, lengthInside, overlapScore, placeLabels } from './labels.ts';
import { GEOMETRY_PROPS, geometryState } from './node.ts';

const defaults = Object.fromEntries(Object.entries(GEOMETRY_PROPS).map(([k, d]) => [k, d.default]));

/** A dense construction: a regular decagon in its circle, every diagonal from one vertex, side midpoints and an angle, all labeled. */
function dense(): Element[] {
  const n = 10;
  const names = 'ABCDEFGHIJ';
  const els: Element[] = [{ id: 'O', kind: 'point', at: [400, 300], label: 'O' }];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    els.push({
      id: names[i] as string,
      kind: 'point',
      at: [400 + 170 * Math.cos(a), 300 + 170 * Math.sin(a)],
      label: names[i] as string,
    });
  }
  els.push({ id: 'c', kind: 'circle', center: 'O', through: 'A' });
  for (let i = 0; i < n; i++) {
    const p = names[i] as string;
    const q = names[(i + 1) % n] as string;
    els.push({ id: `s${i}`, kind: 'segment', from: p, to: q, label: `s_{${i + 1}}` });
    els.push({ id: `M${i}`, kind: 'midpoint', of: [p, q], label: `M_{${i + 1}}` });
  }
  for (let i = 2; i < n - 1; i++) els.push({ id: `d${i}`, kind: 'segment', from: 'A', to: names[i] as string });
  els.push({ id: 'OA', kind: 'segment', from: 'O', to: 'A' });
  els.push({ id: 'OB', kind: 'segment', from: 'O', to: 'B' });
  els.push({ id: 'theta', kind: 'angle', at: 'O', from: 'A', to: 'B', label: '\\theta' });
  return els;
}

const inside = (b: Box, e: Box) => b.x0 >= e.x0 && b.y0 >= e.y0 && b.x1 <= e.x1 && b.y1 <= e.y1;

describe('label placement', () => {
  it('keeps every label of a dense construction clear of the other labels, the points and the lines', () => {
    const state = geometryState({ ...defaults, elements: dense(), extent: [0, 0, 800, 600], labelSize: 26 });
    const labels = state.labels;
    expect(labels).toHaveLength(32);
    const extent: Box = { x0: 0, y0: 0, x1: 800, y1: 600 };
    let labelOverlap = 0;
    for (let i = 0; i < labels.length; i++) {
      expect(inside((labels[i] as (typeof labels)[0]).box, extent), labels[i]?.id).toBe(true);
      for (let j = i + 1; j < labels.length; j++) {
        labelOverlap += boxOverlap((labels[i] as (typeof labels)[0]).box, (labels[j] as (typeof labels)[0]).box);
      }
    }
    expect(labelOverlap).toBe(0);
    // No label covers a point, and almost no line runs through a label.
    const points = state.elements.flatMap((e) =>
      e.shape?.kind === 'point' && e.element.kind === 'point' ? [e.shape.p] : [],
    );
    for (const l of labels) {
      for (const p of points) {
        const cx = Math.min(Math.max(p[0], l.box.x0), l.box.x1);
        const cy = Math.min(Math.max(p[1], l.box.y0), l.box.y1);
        expect(Math.hypot(cx - p[0], cy - p[1]), `${l.id} covers a point`).toBeGreaterThanOrEqual(6);
      }
    }
    const strokes = state.marks.filter((m) => m.type === 'stroke');
    expect(strokes.length).toBeGreaterThan(20);
    let inked = 0;
    for (const l of labels) {
      for (const e of state.elements) {
        const s = e.shape;
        if (s?.kind !== 'line' || !Number.isFinite(s.t0) || !Number.isFinite(s.t1)) continue;
        inked += lengthInside([s.p[0], s.p[1]], [s.p[0] + s.d[0], s.p[1] + s.d[1]], l.box);
      }
    }
    expect(inked).toBeLessThan(1);
  });

  it('beats the first-choice position, which overlaps on the same construction', () => {
    const state = geometryState({ ...defaults, elements: dense(), extent: [0, 0, 800, 600], labelSize: 26 });
    const total = state.labels.reduce((s, l) => s + l.score, 0);
    // The same labels, each forced to its first candidate.
    const naive = placeLabels(
      state.labels.map((l) => ({
        width: l.box.x1 - l.box.x0,
        height: l.box.y1 - l.box.y0,
        candidates: l.candidates.slice(0, 1),
      })),
      state.obstacles,
      state.extent,
    );
    const naiveTotal = naive.reduce((s, l) => s + l.score, 0);
    expect(state.labels.filter((l) => l.choice > 0).length).toBeGreaterThan(3);
    expect(naiveTotal).toBeGreaterThan(100);
    expect(total).toBeLessThan(naiveTotal / 20);
  });

  it('scores overlap with lines, dots, earlier labels and the outside of the extent', () => {
    const box: Box = { x0: 0, y0: 0, x1: 10, y1: 10 };
    expect(lengthInside([-5, 5], [15, 5], box)).toBe(10);
    expect(lengthInside([20, 5], [30, 5], box)).toBe(0);
    expect(overlapScore(box, { segments: [{ a: [-5, 5], b: [15, 5], width: 3 }], discs: [] }, [], null)).toBe(30);
    expect(overlapScore(box, { segments: [], discs: [] }, [{ x0: 5, y0: 5, x1: 20, y1: 20 }], null)).toBe(25);
    expect(overlapScore(box, { segments: [], discs: [] }, [], { x0: 5, y0: 0, x1: 100, y1: 100 })).toBe(50);
    const placed = placeLabels(
      [
        { width: 10, height: 10, candidates: [[5, 5]] },
        {
          width: 10,
          height: 10,
          candidates: [
            [5, 5],
            [30, 5],
          ],
        },
      ],
      { segments: [], discs: [] },
      null,
      0,
    );
    expect(placed.map((p) => p.choice)).toEqual([0, 1]);
  });
});
