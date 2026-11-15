import { rect } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { scene } from '../test/helpers.ts';
import './index.ts';

type B = { x: number; y: number; width: number; height: number };
const overlap = (a: B, b: B) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1e-6 &&
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1e-6;

const box = (
  id: string,
  w: number,
  h: number,
  layout: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) => rect({ id, width: w, height: h, fill: '#fff', layout: { avoid: true, ...layout } as never, ...extra });

describe('collision pass', () => {
  it('separates overlapping avoid nodes along the shorter overlap', () => {
    // Both centered at first; the x overlap (200) is shorter than the y overlap (400), so they part sideways.
    const s = scene([box('a', 200, 400), box('b', 200, 400)]);
    const r = s.at();
    const a = r.boxes.a as B;
    const b = r.boxes.b as B;
    expect(overlap(a, b)).toBe(false);
    expect(a.y).toBeCloseTo(b.y, 6);
    expect(Math.abs(a.x + a.width - b.x) < 1e-6 || Math.abs(b.x + b.width - a.x) < 1e-6).toBe(true);
    expect(r.overlaps).toEqual([]);
  });

  it('keeps the gap an avoid number asks for', () => {
    const s = scene([box('a', 100, 100, { avoid: 30 }), box('b', 100, 100)]);
    const r = s.at();
    const a = r.boxes.a as B;
    const b = r.boxes.b as B;
    const gapX = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
    const gapY = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
    expect(Math.max(gapX, gapY)).toBeCloseTo(30, 6);
  });

  it('reports overlaps that required relations pin in place', () => {
    const s = scene([box('a', 200, 100, { centerIn: 'frame' }), box('b', 200, 100, { centerIn: 'frame' })]);
    const r = s.at();
    expect(r.overlaps).toEqual([{ a: 'a', b: 'b', area: 200 * 100 }]);
    expect(r.issues.map((i) => [i.code, i.nodeId, i.otherId])).toEqual([['OMNI_LAYOUT_OVERLAP', 'a', 'b']]);
  });

  it('resolves a crowd in up to 8 passes', () => {
    const s = scene(Array.from({ length: 6 }, (_, i) => box(`n${i}`, 120, 80)));
    const r = s.at();
    const boxes = Object.values(r.boxes);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i] as B, boxes[j] as B)).toBe(false);
    expect(r.overlaps).toEqual([]);
  });

  it('ignores nodes outside their window', () => {
    const s = scene([box('early', 200, 100, {}, { window: [0, 1] }), box('late', 200, 100, {}, { window: [1, 2] })]);
    expect(s.at(0.5).boxes.early).toEqual(s.at(0.5).boxes.late);
    expect(s.at(0.5).overlaps).toEqual([]);
  });
});
