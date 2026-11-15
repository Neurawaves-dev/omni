import { group, keyframes, rect } from '@omni/core';
import { text, textReady } from '@omni/text';
import { beforeAll, describe, expect, it } from 'vitest';
import { scene } from '../test/helpers.ts';
import { column, grid, row, stack } from './index.ts';

beforeAll(async () => {
  await textReady();
});

const box = (id: string, width: number, height: number, extra: Record<string, unknown> = {}) =>
  rect({ id, width, height, fill: '#fff', ...extra });

describe('containers', () => {
  it('lays out a row with gap, padding, justify and align', () => {
    const s = scene([
      row({
        id: 'r',
        x: 500,
        y: 400,
        gap: 10,
        padding: [5, 20, 5, 20],
        align: 'center',
        children: [box('a', 100, 50), box('b', 60, 80), box('c', 40, 20)],
      }),
    ]);
    const r = s.at();
    // Width 20 + 100 + 10 + 60 + 10 + 40 + 20 = 260, height 5 + 80 + 5 = 90, centered on (500, 400).
    expect(r.boxes.r).toEqual({ x: 370, y: 355, width: 260, height: 90 });
    expect(r.boxes.a).toEqual({ x: 390, y: 375, width: 100, height: 50 });
    expect(r.boxes.b).toEqual({ x: 500, y: 360, width: 60, height: 80 });
    expect(r.boxes.c).toEqual({ x: 570, y: 390, width: 40, height: 20 });
  });

  it('stretches children that leave a size out, distributes with justify and wraps', () => {
    const s = scene([
      column({
        id: 'col',
        x: 500,
        y: 400,
        width: 300,
        children: [rect({ id: 'full', height: 20, fill: '#fff' }), box('fixed', 100, 20)],
      }),
      row({
        id: 'spread',
        width: 500,
        justify: 'between',
        align: 'start',
        layout: { below: 'col', alignX: 'col' },
        children: [box('p', 50, 10), box('q', 50, 10), box('w', 50, 30)],
      }),
      row({
        id: 'wrapped',
        width: 230,
        wrap: true,
        gap: 10,
        align: 'start',
        layout: { below: 'spread' },
        children: [box('w1', 100, 10), box('w2', 100, 10), box('w3', 100, 10)],
      }),
    ]);
    const r = s.at();
    expect(r.boxes.full).toMatchObject({ width: 300, height: 20 });
    expect(r.boxes.fixed).toMatchObject({ width: 100 });
    expect(r.boxes.q?.x).toBeCloseTo((r.boxes.spread?.x ?? 0) + 225, 4);
    expect(r.boxes.w?.x).toBeCloseTo((r.boxes.spread?.x ?? 0) + 450, 4);
    expect(r.boxes.w3?.y).toBeCloseTo((r.boxes.wrapped?.y ?? 0) + 20, 4);
    // The stretched rect draws at the column's width.
    expect(s.ops().find((o) => o.id === 'full')?.rect.width).toBe(300);
  });

  it('lays out a grid of equal cells and a stack of overlaid children', () => {
    const s = scene([
      grid({
        id: 'g',
        columns: 3,
        gap: 10,
        width: 320,
        align: 'center',
        justify: 'start',
        x: 300,
        y: 200,
        children: [box('g0', 50, 20), box('g1', 50, 40), box('g2', 50, 20), box('g3', 50, 20)],
      }),
      stack({
        id: 's',
        padding: 10,
        fill: '#123',
        radius: 8,
        layout: { below: { to: 'g', margin: 20 }, alignX: 'g' },
        children: [rect({ id: 'bg', fill: '#456' }), box('fg', 120, 30, { layout: { margin: 5 } })],
      }),
    ]);
    const r = s.at();
    const g = r.boxes.g as { x: number; y: number };
    expect(r.boxes.g).toMatchObject({ width: 320, height: 40 + 10 + 20 });
    expect(r.boxes.g0).toEqual({ x: g.x, y: g.y + 10, width: 50, height: 20 });
    expect(r.boxes.g2?.x).toBeCloseTo(g.x + 220, 4);
    expect(r.boxes.g3).toEqual({ x: g.x, y: g.y + 50, width: 50, height: 20 });
    // The stack is as large as its largest child (bg's natural height is the rect default, 100) plus margins
    // and padding; children that leave a size out stretch.
    expect(r.boxes.s).toMatchObject({ width: 120 + 10 + 20, height: 100 + 20 });
    expect(r.boxes.bg).toMatchObject({ width: 130, height: 100 });
    expect(r.boxes.fg).toMatchObject({ width: 120, height: 30 });
    const bg = s.ops().find((o) => o.id === 's');
    expect(bg?.rect).toEqual({ x: -75, y: -60, width: 150, height: 120 });
    expect(bg?.radii).toEqual([8, 8, 8, 8]);
  });

  it('wraps text at the width a container gives it', () => {
    const words = 'Layout by relation lets small models build clean scenes without computing pixels.';
    const s = scene([
      column({
        id: 'c',
        width: 300,
        x: 500,
        y: 400,
        gap: 12,
        children: [text({ id: 'head', text: 'Title', size: 40 }), text({ id: 'body', text: words, size: 24 })],
      }),
    ]);
    const r = s.at();
    expect(r.boxes.body?.width).toBe(300);
    expect(r.boxes.body?.height).toBeGreaterThan(60);
    expect(r.boxes.c?.height).toBeCloseTo((r.boxes.head?.height ?? 0) + 12 + (r.boxes.body?.height ?? 0), 3);
  });

  it('lays a row right to left, and lets relations target container children', () => {
    const s = scene([
      row({
        id: 'rtl',
        direction: 'rtl',
        gap: 10,
        x: 500,
        y: 100,
        children: [box('first', 100, 20), box('second', 50, 20)],
      }),
      box('under', 50, 20, { layout: { below: 'first', alignX: { to: 'first', edge: 'right' } } }),
    ]);
    const r = s.at();
    expect((r.boxes.first?.x ?? 0) > (r.boxes.second?.x ?? 0)).toBe(true);
    expect(r.boxes.under?.x).toBeCloseTo((r.boxes.first?.x ?? 0) + 50, 4);
    expect(r.boxes.under?.y).toBeCloseTo((r.boxes.first?.y ?? 0) + 20, 4);
  });

  it('lays out a stack inside a column, and a row inside that stack', () => {
    const s = scene([
      column({
        id: 'outer',
        x: 500,
        y: 400,
        gap: 10,
        align: 'start',
        children: [
          box('above', 80, 20),
          stack({
            id: 'card',
            padding: 8,
            children: [row({ id: 'inner', gap: 4, children: [box('i0', 30, 30), box('i1', 50, 10)] })],
          }),
        ],
      }),
    ]);
    const r = s.at();
    expect(r.boxes.card).toMatchObject({ width: 30 + 4 + 50 + 16, height: 30 + 16 });
    expect(r.boxes.inner).toMatchObject({ x: (r.boxes.card?.x ?? 0) + 8, y: (r.boxes.card?.y ?? 0) + 8 });
    expect(r.boxes.i1?.x).toBeCloseTo((r.boxes.card?.x ?? 0) + 8 + 34, 4);
    expect(r.boxes.card?.y).toBeCloseTo((r.boxes.above?.y ?? 0) + 30, 4);
  });

  it('follows animated sizes inside a container, and positions follow in local space', () => {
    const s = scene([
      group({
        id: 'shift',
        x: 100,
        y: 50,
        children: [
          row({
            id: 'bars',
            align: 'end',
            gap: 4,
            height: 200,
            layout: { centerIn: 'frame' },
            children: [
              box('bar', 20, 0, {
                height: keyframes([
                  [0, 20],
                  [1, 180],
                ]),
              }),
              box('other', 20, 50),
            ],
          }),
          box('label', 40, 10, { layout: { above: { to: 'bar', margin: 6 }, alignX: 'bar' } }),
        ],
      }),
    ]);
    for (const t of [0, 0.5, 1]) {
      const r = s.at(t);
      const h = 20 + 160 * t;
      const bar = r.boxes.bar as { x: number; y: number; height: number };
      expect(bar.height).toBeCloseTo(h, 4);
      expect(bar.y + bar.height).toBeCloseTo(400 + 100, 4);
      expect((r.boxes.label?.y ?? 0) + 10).toBeCloseTo(bar.y - 6, 4);
      // The label is drawn where its box is, though its parent group is shifted.
      const op = s.ops(t).find((o) => o.id === 'label');
      expect((op?.matrix[5] ?? 0) - 5).toBeCloseTo(r.boxes.label?.y ?? 0, 4);
    }
  });
});
