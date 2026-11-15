import { rect, tween } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { opBox, scene } from '../test/helpers.ts';
import './index.ts';

const box = (id: string, extra: Record<string, unknown> = {}) =>
  rect({ id, width: 200, height: 100, fill: '#fff', ...extra });

describe('relations', () => {
  it('places by below, above, leftOf, rightOf with margins', () => {
    const s = scene([
      box('a', { x: 500, y: 400 }),
      box('b', { layout: { below: 'a', alignX: 'a', margin: 10 } }),
      box('c', { layout: { above: 'a', alignX: 'a', margin: 20 } }),
      box('d', { layout: { leftOf: 'a', alignY: 'a', margin: 5 } }),
      box('e', { layout: { rightOf: 'a', alignY: { to: 'a', edge: 'top' }, margin: 5 } }),
    ]);
    const r = s.at();
    expect(r.boxes.a).toEqual({ x: 400, y: 350, width: 200, height: 100 });
    expect(r.boxes.b).toEqual({ x: 400, y: 460, width: 200, height: 100 });
    expect(r.boxes.c).toEqual({ x: 400, y: 230, width: 200, height: 100 });
    expect(r.boxes.d).toEqual({ x: 195, y: 350, width: 200, height: 100 });
    expect(r.boxes.e).toEqual({ x: 605, y: 350, width: 200, height: 100 });
    expect(r.unsatisfiable).toEqual([]);
    // The drawn rects match the boxes.
    for (const op of s.ops()) expect(opBox(op)).toEqual(r.boxes[op.id]);
  });

  it('aligns edges, stretches, centers and keeps nodes inside', () => {
    const s = scene([
      box('a', { x: 300, y: 200 }),
      rect({
        id: 'wide',
        height: 40,
        fill: '#fff',
        layout: { alignX: { to: 'frame', edge: 'stretch', margin: 50 }, below: 'a' },
      }),
      box('mid', { layout: { centerIn: 'frame' } }),
      box('in', { layout: { inside: { to: 'frame', margin: 30 }, alignX: { to: 'frame', edge: 'right' } } }),
    ]);
    const r = s.at();
    expect(r.boxes.wide).toEqual({ x: 50, y: 250, width: 900, height: 40 });
    expect(r.boxes.mid).toEqual({ x: 400, y: 350, width: 200, height: 100 });
    // alignX right (required) pulls it to the frame's edge, but inside (also required) conflicts: reported.
    expect(r.unsatisfiable.map((u) => u.relation)).toEqual(['inside']);
  });

  it('lets raw x and y win, and follows a moving target', () => {
    const s = scene([
      box('mover', { x: tween(100, 700, { duration: 1, easing: 'linear' }), y: 100 }),
      box('follower', { x: 50, layout: { below: 'mover', margin: 8, alignX: 'mover' } }),
      box('tag', { layout: { rightOf: { to: 'mover', margin: 12 }, alignY: 'mover' } }),
    ]);
    for (const t of [0, 0.5, 1]) {
      const r = s.at(t);
      const mx = 100 + 600 * t;
      expect(r.boxes.mover?.x).toBeCloseTo(mx - 100, 9);
      expect(r.boxes.tag?.x).toBeCloseTo(mx + 100 + 12, 9);
      // follower's raw x wins over alignX, which is then unsatisfiable.
      expect(r.boxes.follower?.x).toBeCloseTo(50 - 100, 9);
      expect(r.boxes.follower?.y).toBeCloseTo(100 + 50 + 8, 9);
      expect(r.unsatisfiable.map((u) => `${u.node}.${u.relation}`)).toEqual(['follower.alignX']);
    }
  });

  it('stretches a size left out between two required relations, and keeps an explicit one', () => {
    const s = scene([
      box('top', { x: 500, y: 100 }),
      box('bottom', { x: 500, y: 700 }),
      rect({
        id: 'fill',
        width: 300,
        fill: '#fff',
        layout: { below: { to: 'top', margin: 10 }, above: { to: 'bottom', margin: 10 } },
      }),
      box('fixed', { layout: { below: 'top', above: 'bottom' } }),
    ]);
    const r = s.at();
    expect(r.boxes.fill).toMatchObject({ y: 160, height: 480, width: 300 });
    expect(r.unsatisfiable.map((u) => `${u.node}.${u.relation}`)).toEqual(['fixed.above']);
    const fill = s.ops().find((o) => o.id === 'fill');
    expect(fill?.rect.height).toBeCloseTo(480, 9);
  });

  it('applies aspect from the width and soft strengths below required', () => {
    const s = scene([
      rect({ id: 'wide', width: 320, fill: '#fff', layout: { aspect: 16 / 9, centerIn: 'frame' } }),
      box('soft', { x: 100, layout: { alignX: { to: 'wide', strength: 'weak' }, below: 'wide' } }),
    ]);
    const r = s.at();
    expect(r.boxes.wide).toMatchObject({ width: 320, height: 180 });
    expect(r.boxes.soft?.x).toBe(0);
    expect(r.unsatisfiable).toEqual([]);
  });

  it('centers a node with nothing placing it, in its parent box or the frame', () => {
    const s = scene([box('alone', { layout: { avoid: true } })]);
    expect(s.at().boxes.alone).toEqual({ x: 400, y: 350, width: 200, height: 100 });
  });
});
