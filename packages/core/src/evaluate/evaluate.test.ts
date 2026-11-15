import { describe, expect, it } from 'vitest';
import { comp, leaf } from '../../test/helpers.ts';
import { driver, keyframes, spring, tween } from '../builders/animate.ts';
import { ellipse, group, image, path, rect } from '../builders/nodes.ts';
import type { ExprContext } from '../expr.ts';
import type { EllipseOp, ImageOp, PathOp, RectOp } from '../frame-state.ts';
import { transformPoint } from '../matrix.ts';
import { createRegistry } from '../registry.ts';
import { evaluate, evaluateFrame, prepare } from './evaluate.ts';

const close = (a: readonly number[], b: readonly number[], eps = 1e-9): void => {
  a.forEach((v, i) => {
    expect(Math.abs(v - (b[i] as number))).toBeLessThan(eps);
  });
};

describe('FrameState for built-in node types', () => {
  it('resolves world matrices through nested groups', () => {
    const ir = comp([
      group({
        id: 'g',
        x: 50,
        y: 50,
        rotation: 90,
        scale: 2,
        children: [rect({ id: 'r', x: 10, width: 4, height: 2, fill: '#fff' })],
      }),
    ]);
    const op = leaf(evaluate(ir, 0), 'r') as RectOp;
    // Local point (0, 0) of r is at (10, 0) in g, scaled to (20, 0), rotated to (0, 20), moved to (50, 70).
    close(transformPoint(op.matrix, 0, 0), [50, 70]);
    close(transformPoint(op.matrix, 1, 0), [50, 72]);
    expect(op.rect).toEqual({ x: -2, y: -1, width: 4, height: 2 });
  });

  it('pivots on origin without moving the node', () => {
    const ir = comp([
      rect({ id: 'r', x: 50, y: 50, width: 20, height: 20, originX: -10, originY: -10, rotation: 90, fill: '#fff' }),
    ]);
    const op = leaf(evaluate(ir, 0), 'r') as RectOp;
    close(transformPoint(op.matrix, -10, -10), [40, 40]);
  });

  it('resolves fills, gradients and strokes with dash and trim', () => {
    const ir = comp([
      rect({
        id: 'r',
        width: 40,
        height: 20,
        radius: [30, 30, 0, 0],
        fill: {
          type: 'linear',
          from: [-20, 0],
          to: [20, 0],
          stops: [
            { offset: 0, color: '#000' },
            { offset: 1, color: 'white' },
          ],
        },
        stroke: 'rgb(255 0 0)',
        strokeWidth: 3,
        dash: [4],
        trimEnd: 0.5,
      }),
    ]);
    const op = leaf(evaluate(ir, 0), 'r') as RectOp;
    expect(op.radii).toEqual([20, 20, 0, 0]);
    expect(op.fill).toEqual({
      type: 'linear',
      from: [-20, 0],
      to: [20, 0],
      stops: [
        { offset: 0, color: [0, 0, 0, 1] },
        { offset: 1, color: [1, 1, 1, 1] },
      ],
      spread: 'pad',
    });
    expect(op.stroke).toEqual({
      paint: { type: 'solid', color: [1, 0, 0, 1] },
      width: 3,
      cap: 'butt',
      join: 'miter',
      miterLimit: 4,
      dash: [4, 4],
      dashOffset: 0,
      trim: { start: 0, end: 0.5, offset: 0 },
    });
  });

  it('draws ellipses, paths and images', () => {
    const ir = comp(
      [
        ellipse({ id: 'e', width: 30, height: 10, fill: '#00f' }),
        path({ id: 'p', d: 'M0 0 L10 10', stroke: '#fff', strokeWidth: 2, fillRule: 'evenodd' }),
        image({ id: 'i', asset: 'logo', width: 100, height: 50, fit: 'cover' }),
        image({ id: 'j', asset: 'logo', fit: 'contain', width: 100, height: 100 }),
      ],
      { assets: { logo: { kind: 'image', src: 'logo.png', width: 200, height: 200 } } },
    );
    const state = evaluate(ir, 0);
    expect((leaf(state, 'e') as EllipseOp).rect).toEqual({ x: -15, y: -5, width: 30, height: 10 });
    const p = leaf(state, 'p') as PathOp;
    expect([p.d, p.fillRule, p.fill, p.stroke?.width]).toEqual(['M0 0 L10 10', 'evenodd', null, 2]);
    const i = leaf(state, 'i') as ImageOp;
    expect(i.dst).toEqual({ x: -50, y: -25, width: 100, height: 50 });
    expect(i.srcRect).toEqual({ x: 0, y: 50, width: 200, height: 100 });
    expect(i.src).toBe('logo.png');
    const j = leaf(state, 'j') as ImageOp;
    expect(j.dst).toEqual({ x: -50, y: -50, width: 100, height: 100 });
    expect(j.srcRect).toBeNull();
  });

  it('opens a layer for group opacity, blend modes and clips', () => {
    const ir = comp([
      group({
        id: 'g',
        opacity: 0.5,
        blend: 'multiply',
        clip: { shape: 'rect', x: 0, y: 0, width: 50, height: 50, radius: 100 },
        children: [rect({ id: 'a', fill: '#fff' }), rect({ id: 'b', fill: '#000' })],
      }),
      rect({ id: 'c', opacity: 0.25, blend: 'screen', fill: '#fff' }),
    ]);
    const state = evaluate(ir, 0);
    expect(state.ops.map((op) => `${op.op}:${op.id}`)).toEqual(['begin:g', 'rect:a', 'rect:b', 'end:g', 'rect:c']);
    const begin = state.ops[0];
    expect(begin).toMatchObject({
      op: 'begin',
      opacity: 0.5,
      blend: 'multiply',
      clip: { shape: 'rect', radii: [25, 25, 25, 25] },
    });
    expect(leaf(state, 'a')).toMatchObject({ opacity: 1, blend: 'normal' });
    expect(leaf(state, 'c')).toMatchObject({ opacity: 0.25, blend: 'screen' });
  });

  it('orders siblings by zIndex, keeping children order on ties', () => {
    const ir = comp([
      rect({ id: 'a', fill: '#fff', zIndex: 2 }),
      rect({ id: 'b', fill: '#fff' }),
      rect({
        id: 'c',
        fill: '#fff',
        zIndex: keyframes([
          [0, -1],
          [1, 5],
        ]),
      }),
      rect({ id: 'd', fill: '#fff' }),
    ]);
    expect(evaluate(ir, 0).ops.map((op) => op.id)).toEqual(['c', 'b', 'd', 'a']);
    expect(evaluate(ir, 1).ops.map((op) => op.id)).toEqual(['b', 'd', 'a', 'c']);
  });

  it('skips invisible, transparent and paintless nodes', () => {
    const ir = comp([
      rect({ id: 'hidden', fill: '#fff', visible: false }),
      group({ id: 'clear', opacity: 0, children: [rect({ id: 'inside', fill: '#fff' })] }),
      rect({ id: 'empty' }),
      rect({ id: 'shown', fill: '#fff' }),
    ]);
    expect(evaluate(ir, 0).ops.map((op) => op.id)).toEqual(['shown']);
  });

  it('interpolates tweens, keyframes with easing, and springs', () => {
    const ir = comp([
      rect({
        id: 'r',
        fill: tween('#000000', '#ffffff', { duration: 2 }),
        x: keyframes([
          [0, 0],
          [1, 100, 'quad-in'],
          [2, 0],
        ]),
        y: spring(0, 100, { stiffness: 100, damping: 10 }),
        opacity: tween(0.2, 1, { start: 1, duration: 1, easing: 'linear' }),
      }),
    ]);
    const at = (t: number) => leaf(evaluate(ir, t), 'r') as RectOp;
    expect(at(0.5).matrix[4]).toBeCloseTo(25, 9);
    expect(at(1.5).matrix[4]).toBeCloseTo(50, 9);
    expect(at(1.5).opacity).toBeCloseTo(0.6, 12);
    expect(at(10).matrix[5]).toBe(100);
    expect(at(0.3).matrix[5]).toBeGreaterThan(100);
    expect((at(2).fill as { color: number[] }).color).toEqual([1, 1, 1, 1]);
  });

  it('fades paints in from null', () => {
    const ir = comp([rect({ id: 'r', fill: tween(null, '#ff0000', { duration: 1, easing: 'linear' }) })]);
    const op = leaf(evaluate(ir, 0.5), 'r') as RectOp;
    close((op.fill as { color: number[] }).color, [1, 0, 0, 0.5]);
  });

  it('clamps out-of-range results, for example springs overshooting below zero', () => {
    const ir = comp([
      rect({ id: 'r', fill: '#fff', width: spring(100, 0, { stiffness: 300, damping: 5 }), opacity: 7 }),
    ]);
    const states = [0.1, 0.2, 0.3, 0.4].map((t) => leaf(evaluate(ir, t), 'r') as RectOp | undefined);
    for (const op of states) if (op !== undefined) expect(op.rect.width).toBeGreaterThanOrEqual(0);
    expect(states.find((op) => op !== undefined)?.opacity).toBe(1);
  });

  it('evaluates by frame index with t = frame * den / num', () => {
    const ir = comp([rect({ id: 'r', fill: '#fff', x: (ctx: ExprContext) => ctx.time })], {
      fps: { num: 30000, den: 1001 },
    });
    const state = evaluateFrame(ir, 30);
    expect(state.frame).toBe(30);
    expect(state.t).toBe((30 * 1001) / 30000);
    expect(leaf(state, 'r')?.matrix[4]).toBe(state.t);
  });

  it('rejects non-finite times', () => {
    expect(() => evaluate(comp([]), Number.NaN)).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_BAD_TIME' }));
  });
});

describe('expressions', () => {
  it('receive t, frame, fps, props, other nodes, rng and theme', () => {
    const ir = comp(
      [
        rect({ id: 'a', fill: '#fff', width: 30, x: (ctx: ExprContext) => (ctx.props.width as number) + ctx.frame }),
        rect({
          id: 'b',
          fill: '#fff',
          x: (ctx: ExprContext) => (ctx.prop('a', 'x') as number) * 2,
          y: (ctx: ExprContext) => ctx.rng.next(),
          rotation: (ctx: ExprContext) => (ctx.theme.angle as number) ?? 0,
        }),
      ],
      { seed: 9 },
    );
    const state = prepare(ir, { theme: { angle: 45 } }).evaluate(1);
    expect(leaf(state, 'a')?.matrix[4]).toBe(40);
    const b = leaf(state, 'b') as RectOp;
    expect(b.matrix[4]).toBe(80);
    expect(b.matrix[5]).toBe(leaf(prepare(ir, { theme: { angle: 45 } }).evaluate(1), 'b')?.matrix[5]);
    expect(b.matrix[5]).toBe(leaf(prepare(ir, { theme: { angle: 45 } }).evaluate(2), 'b')?.matrix[5]);
    close(b.matrix.slice(0, 2), [Math.SQRT1_2, Math.SQRT1_2]);
  });

  it('give each node its own random stream, so adding a node changes nothing else', () => {
    const random = (id: string) => rect({ id, fill: '#fff', x: (ctx: ExprContext) => ctx.rng.next() });
    const one = evaluate(comp([random('a')], { seed: 3 }), 0);
    const two = evaluate(comp([random('z'), random('a')], { seed: 3 }), 0);
    expect(leaf(two, 'a')?.matrix[4]).toBe(leaf(one, 'a')?.matrix[4]);
    expect(leaf(two, 'z')?.matrix[4]).not.toBe(leaf(two, 'a')?.matrix[4]);
  });

  it('report cycles, throws and bad results with codes and paths', () => {
    const cycle = comp([
      rect({
        id: 'r',
        fill: '#fff',
        width: (ctx: ExprContext) => ctx.props.height as number,
        height: (ctx: ExprContext) => ctx.props.width as number,
      }),
    ]);
    expect(() => evaluate(cycle, 0)).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_EXPR_CYCLE' }));
    const throws = comp([
      rect({
        id: 'r',
        fill: '#fff',
        x: () => {
          throw new Error('nope');
        },
      }),
    ]);
    expect(() => evaluate(throws, 0)).toThrowError(
      expect.objectContaining({ code: 'OMNI_CORE_EXPR_THROW', path: 'nodes.r.props.x' }),
    );
    const bad = comp([rect({ id: 'r', fill: '#fff', x: () => 'left' as unknown as number })]);
    expect(() => evaluate(bad, 0)).toThrowError(
      expect.objectContaining({ code: 'OMNI_CORE_BAD_VALUE', path: 'nodes.r.props.x' }),
    );
    const missing = comp([rect({ id: 'r', fill: '#fff', x: (ctx: ExprContext) => ctx.prop('nobody', 'x') as number })]);
    expect(() => evaluate(missing, 0)).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_UNKNOWN_NODE' }));
  });
});

describe('drivers', () => {
  it('hold the latest sample at or before t, and the default before any', () => {
    const ir = comp([rect({ id: 'r', fill: '#fff', x: driver('pointer.x', 5) })]);
    const drivers = { 'pointer.x': { times: [1, 2], values: [10, 20] } };
    const x = (t: number) => leaf(evaluate(ir, t, { drivers }), 'r')?.matrix[4];
    expect([x(0.5), x(1), x(1.5), x(3)]).toEqual([5, 10, 10, 20]);
    expect(leaf(evaluate(ir, 3), 'r')?.matrix[4]).toBe(5);
    expect(() => evaluate(ir, 1, { drivers: { 'pointer.x': { times: [2, 1], values: [1, 2] } } })).toThrowError(
      expect.objectContaining({ code: 'OMNI_CORE_BAD_TIME' }),
    );
  });
});

describe('custom node types', () => {
  it('come from a registry and emit custom ops', () => {
    const registry = createRegistry();
    registry.register({
      type: 'test.dot',
      props: { size: { type: { kind: 'number', min: 0 }, default: 4 } },
      emit: (ctx) => ({
        op: 'custom',
        kind: 'dot',
        id: ctx.id,
        matrix: ctx.matrix,
        opacity: ctx.opacity,
        blend: ctx.blend,
        data: { size: ctx.props.size as number },
      }),
    });
    const ir = comp([{ type: 'test.dot', id: 'd', props: { size: 9 }, children: [] }], { registry });
    expect(evaluate(ir, 0, { registry }).ops[0]).toMatchObject({ op: 'custom', kind: 'dot', data: { size: 9 } });
    expect(() => evaluate(ir, 0)).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_UNKNOWN_NODE_TYPE' }));
    expect(() => registry.register({ type: 'test.dot', props: {} })).toThrowError(
      expect.objectContaining({ code: 'OMNI_CORE_DUPLICATE_NODE_TYPE' }),
    );
    expect(() =>
      registry.register({ type: 'test.bad', props: { x: { type: { kind: 'number' }, default: 0 } } }),
    ).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_BAD_VALUE' }));
  });
});
