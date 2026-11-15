import { describe, expect, it } from 'vitest';
import { comp, xAt } from '../../test/helpers.ts';
import type { ExprContext } from '../expr.ts';
import { keyframes, tween } from './animate.ts';
import { group, rect } from './nodes.ts';
import { delay, hold, loop, remap, sequence, speed, speedRamp, stagger } from './time.ts';

// x shows the node's local time, so tests read time straight off the draw list.
const clock = (id: string) => rect({ id, width: 10, height: 10, fill: '#fff', x: (ctx: ExprContext) => ctx.t });

describe('time helpers', () => {
  it('delay shifts the local timeline', () => {
    const ir = comp([delay(clock('a'), 2)]);
    expect(xAt(ir, 'a', 5)).toBe(3);
  });

  it('speed and speed ramps change the rate', () => {
    expect(xAt(comp([speed(clock('a'), 2)]), 'a', 3)).toBe(6);
    const ramped = comp([
      speedRamp(clock('a'), [
        { at: 0, speed: 1 },
        { at: 2, speed: 3 },
      ]),
    ]);
    expect(xAt(ramped, 'a', 2)).toBeCloseTo(4, 12);
    expect(xAt(ramped, 'a', 3)).toBeCloseTo(7, 12);
  });

  it('loop and hold', () => {
    expect(xAt(comp([loop(clock('a'), { period: 1.5 })]), 'a', 4)).toBeCloseTo(1, 12);
    expect(xAt(comp([loop(clock('a'), { period: 2, mode: 'pingpong' })]), 'a', 3)).toBe(1);
    expect(xAt(comp([hold(clock('a'), { at: 1, duration: 2 })]), 'a', 2.5)).toBe(1);
  });

  it('remap with a curve', () => {
    const ir = comp([
      remap(clock('a'), [
        [0, 0],
        [4, 2],
      ]),
    ]);
    expect(xAt(ir, 'a', 2)).toBe(1);
  });

  it('nested time ops compose: children see their parent local time', () => {
    const inner = group({ id: 'inner', children: [delay(clock('a'), 1)], time: [{ op: 'rate', rate: 2 }] });
    const outer = group({ id: 'outer', children: [inner], time: [{ op: 'shift', by: 3 }] });
    // local(a) = ((t - 3) * 2) - 1
    expect(xAt(comp([outer]), 'a', 5)).toBe(3);
  });

  it('stagger delays each node more than the last, from any side', () => {
    const [a, b, c] = stagger([clock('a'), clock('b'), clock('c')], 0.5);
    const ir = comp([a, b, c].filter((s) => s !== undefined));
    expect([xAt(ir, 'a', 2), xAt(ir, 'b', 2), xAt(ir, 'c', 2)]).toEqual([2, 1.5, 1]);
    const centered = comp(stagger([clock('a'), clock('b'), clock('c')], 1, { from: 'center' }));
    expect([xAt(centered, 'a', 3), xAt(centered, 'b', 3), xAt(centered, 'c', 3)]).toEqual([2, 3, 2]);
    const reversed = comp(stagger([clock('a'), clock('b')], 1, { from: 'end', start: 0.5 }));
    expect([xAt(reversed, 'a', 3), xAt(reversed, 'b', 3)]).toEqual([1.5, 2.5]);
  });

  it('sequence places nodes back to back and shows each only for its duration', () => {
    const ir = comp(sequence([[clock('a'), 1], { node: clock('b'), duration: 2 }], { gap: 0.5 }));
    expect(xAt(ir, 'a', 0.5)).toBe(0.5);
    expect(xAt(ir, 'b', 0.5)).toBeUndefined();
    expect(xAt(ir, 'a', 1.2)).toBeUndefined();
    expect(xAt(ir, 'b', 2)).toBe(0.5);
    expect(xAt(ir, 'b', 3.6)).toBeUndefined();
  });

  it('sequence keeps a node own window by wrapping it', () => {
    const windowed = { ...clock('a'), window: [0.5, 10] as [number, number] };
    const ir = comp(sequence([[windowed, 2]], { start: 1 }));
    expect(xAt(ir, 'a', 1.2)).toBeUndefined();
    expect(xAt(ir, 'a', 2)).toBe(1);
  });

  it('windows move with delays, so staggered windows stay aligned with their animation', () => {
    const node = rect({ id: 'a', fill: '#fff', window: [0, 1], x: tween(0, 10, { duration: 1, easing: 'linear' }) });
    const ir = comp([delay(node, 2)]);
    expect(xAt(ir, 'a', 1.5)).toBeUndefined();
    expect(xAt(ir, 'a', 2.5)).toBe(5);
    expect(xAt(ir, 'a', 3)).toBeUndefined();
  });

  it('keyframes on a looped node repeat', () => {
    const node = rect({
      id: 'a',
      fill: '#fff',
      x: keyframes([
        [0, 0],
        [1, 10],
      ]),
    });
    const ir = comp([loop(node, { period: 1 })]);
    expect(xAt(ir, 'a', 3.5)).toBe(5);
  });
});
