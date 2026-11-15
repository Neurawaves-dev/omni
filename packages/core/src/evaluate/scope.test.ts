import { describe, expect, it } from 'vitest';
import { keyframes } from '../builders/animate.ts';
import { composition } from '../builders/composition.ts';
import { group, node, path, rect } from '../builders/nodes.ts';
import type { BeginOp, DrawOp } from '../frame-state.ts';
import { enumOf, NUMBER, PATH_DATA, setPathInterpolator } from '../props/kinds.ts';
import { createRegistry } from '../registry.ts';
import { prepare } from './evaluate.ts';

function toy() {
  const registry = createRegistry();
  registry.register({
    type: 'toy.wrap',
    props: { amount: { type: NUMBER, default: 1 } },
    scope: (ctx) => ({ kind: 'toy', data: { amount: ctx.props.amount as number, size: [ctx.width, ctx.height] } }),
  });
  registry.register({
    type: 'toy.split',
    props: {},
    scope: () => ({ kind: 'toy-split', data: null, mode: 'split' }),
  });
  registry.register({
    type: 'toy.below',
    props: { mode: { type: enumOf('a', 'b'), default: 'a' } },
    scope: (ctx) => ({ kind: 'toy-below', data: { opacity: ctx.opacity, blend: ctx.blend }, mode: 'below' }),
  });
  return registry;
}

const shape = (id: string) => rect({ id, width: 10, height: 10, fill: '#fff' });
const summary = (ops: readonly DrawOp[]): string[] =>
  ops.map((op) =>
    op.op === 'begin'
      ? `begin ${op.id}${op.fx ? `:${op.fx.kind}${op.fx.split ? '+split' : ''}` : ''}`
      : `${op.op} ${op.id}`,
  );

describe('scope effects in evaluate', () => {
  it('wraps a node and its children in one fx scope that carries the node opacity', () => {
    const registry = toy();
    const ir = composition({
      id: 'w',
      width: 200,
      height: 100,
      fps: 10,
      duration: 1,
      registry,
      children: [node('toy.wrap', { id: 'fx', amount: 0.5, opacity: 0.8, children: [shape('a'), shape('b')] })],
    });
    const { ops } = prepare(ir, { registry }).evaluate(0);
    expect(summary(ops)).toEqual(['begin fx:toy', 'rect a', 'rect b', 'end fx']);
    const begin = ops[0] as BeginOp;
    expect(begin).toMatchObject({
      opacity: 0.8,
      blend: 'normal',
      clip: null,
      fx: { data: { amount: 0.5, size: [200, 100] } },
    });
  });

  it('gives every direct child its own unit in split mode, even when a child is hidden', () => {
    const registry = toy();
    const ir = composition({
      id: 's',
      width: 200,
      height: 100,
      fps: 10,
      duration: 1,
      registry,
      children: [
        node('toy.split', {
          id: 'pair',
          children: [group({ id: 'one', children: [shape('a')] }), rect({ id: 'two', visible: false }), shape('three')],
        }),
      ],
    });
    const { ops } = prepare(ir, { registry }).evaluate(0);
    expect(summary(ops)).toEqual([
      'begin pair:toy-split+split',
      'begin one',
      'rect a',
      'end one',
      'begin two',
      'end two',
      'begin three',
      'rect three',
      'end three',
      'end pair',
    ]);
  });

  it('wraps the earlier siblings and the parent drawing in below mode, and not the later ones', () => {
    const registry = toy();
    const ir = composition({
      id: 'b',
      width: 200,
      height: 100,
      fps: 10,
      duration: 1,
      registry,
      children: [
        group({
          id: 'scene',
          children: [shape('under1'), shape('under2'), node('toy.below', { id: 'adj', opacity: 0.4 }), shape('over')],
        }),
      ],
    });
    const { ops } = prepare(ir, { registry }).evaluate(0);
    expect(summary(ops)).toEqual(['begin adj:toy-below', 'rect under1', 'rect under2', 'end adj', 'rect over']);
    expect((ops[0] as BeginOp).fx?.data).toEqual({ opacity: 0.4, blend: 'normal' });
    expect(ops[0]).toMatchObject({ opacity: 1, blend: 'normal', clip: null });
  });

  it('keeps scopes nested when a below-mode node is a direct child of a split scope', () => {
    const registry = toy();
    const ir = composition({
      id: 'bs',
      width: 200,
      height: 100,
      fps: 10,
      duration: 1,
      registry,
      children: [node('toy.split', { id: 'pair', children: [shape('a'), node('toy.below', { id: 'adj' })] })],
    });
    const { ops } = prepare(ir, { registry }).evaluate(0);
    expect(summary(ops)).toEqual([
      'begin pair:toy-split+split',
      'begin a',
      'rect a',
      'end a',
      'begin adj',
      'begin adj:toy-below',
      'end adj',
      'end adj',
      'end pair',
    ]);
  });

  it('leaves plain scenes exactly as they were: no fx field on any begin op', () => {
    const ir = composition({
      id: 'p',
      width: 100,
      height: 100,
      fps: 10,
      duration: 1,
      children: [group({ id: 'g', opacity: 0.5, children: [shape('a')] })],
    });
    const { ops } = prepare(ir).evaluate(0);
    expect('fx' in (ops[0] as object)).toBe(false);
  });
});

describe('path data interpolation hook', () => {
  const frames = keyframes([
    [0, 'M 0 0 L 10 0'],
    [1, 'M 0 0 L 20 0'],
  ]);

  it('switches at the end of the segment without an interpolator', () => {
    setPathInterpolator(null);
    const ir = composition({
      id: 'k',
      width: 10,
      height: 10,
      fps: 10,
      duration: 2,
      children: [path({ id: 'p', d: frames, fill: '#fff' })],
    });
    const d = (t: number) => (prepare(ir).evaluate(t).ops[0] as { d: string }).d;
    expect(d(0.5)).toBe('M 0 0 L 10 0');
    expect(d(1)).toBe('M 0 0 L 20 0');
  });

  it('calls the installed interpolator for in-between times only', () => {
    setPathInterpolator((a, b, u) => `${a}|${b}|${u.toFixed(2)}`);
    try {
      const ir = composition({
        id: 'k',
        width: 10,
        height: 10,
        fps: 10,
        duration: 2,
        children: [path({ id: 'p', d: frames, fill: '#fff' })],
      });
      const d = (t: number) => (prepare(ir).evaluate(t).ops[0] as { d: string }).d;
      expect(d(0)).toBe('M 0 0 L 10 0');
      expect(d(0.5)).toBe('M 0 0 L 10 0|M 0 0 L 20 0|0.50');
      expect(d(1)).toBe('M 0 0 L 20 0');
      expect(PATH_DATA.kind).toBe('string');
    } finally {
      setPathInterpolator(null);
    }
  });
});
