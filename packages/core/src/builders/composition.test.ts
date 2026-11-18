import { describe, expect, it } from 'vitest';
import { comp, leaf, xAt } from '../../test/helpers.ts';
import type { OmniError } from '../errors.ts';
import { evaluate } from '../evaluate/evaluate.ts';
import type { ExprContext } from '../expr.ts';
import { parse, serialize } from '../ir/serialize.ts';
import { at, constant, keyframes, tween } from './animate.ts';
import { composition, nest } from './composition.ts';
import { group, node, rect } from './nodes.ts';

function errorOf(fn: () => unknown): OmniError {
  try {
    fn();
  } catch (error) {
    return error as OmniError;
  }
  throw new Error('expected an error');
}

describe('composition()', () => {
  it('derives ids for anonymous nodes from their path and type', () => {
    const ir = comp([
      rect({ fill: '#fff' }),
      group({ id: 'cards', children: [rect(), rect({ id: 'hero' }), rect(), group({ children: [rect()] })] }),
      rect(),
    ]);
    expect(ir.nodes.root?.children).toEqual(['root/rect-0', 'cards', 'root/rect-1']);
    expect(ir.nodes.cards?.children).toEqual(['cards/rect-0', 'hero', 'cards/rect-1', 'cards/group-0']);
    expect(ir.nodes['cards/group-0']?.children).toEqual(['cards/group-0/rect-0']);
    expect(ir.nodes['cards/rect-1']?.parent).toBe('cards');
  });

  it('builds a frozen, versioned IR with frames from seconds', () => {
    const ir = composition({
      id: 'c',
      width: 1920,
      height: 1080,
      fps: { num: 30000, den: 1001 },
      duration: 10,
      children: [],
    });
    expect(ir.irVersion).toBe(1);
    expect(ir.durationFrames).toBe(300);
    expect(ir.seed).toBe(0);
    expect(Object.isFrozen(ir.nodes)).toBe(true);
    expect(
      composition({ id: 'c', width: 10, height: 10, fps: 24, durationFrames: 5, children: [] }).durationFrames,
    ).toBe(5);
  });

  it('rejects bad and duplicate ids', () => {
    expect(errorOf(() => comp([rect({ id: 'a/b' })])).code).toBe('OMNI_CORE_BAD_ID');
    expect(errorOf(() => comp([rect({ id: 'same' }), rect({ id: 'same' })])).code).toBe('OMNI_CORE_DUPLICATE_ID');
  });

  it('reports every problem at once, each with a path and a suggestion', () => {
    const error = errorOf(() =>
      comp([
        node('rect', { id: 'a', wdith: 10 }),
        node('rect', { id: 'b', fill: 'reed' }),
        node('rect', { id: 'c', x: tween(0, 1, { duration: 1, easing: 'cubic-ot' as never }) }),
        node('blob', { id: 'd' }),
      ]),
    );
    expect(error.code).toBe('OMNI_CORE_UNKNOWN_PROP');
    expect(error.message).toContain('Did you mean "width"?');
    const issues = (error.details?.issues ?? []) as { code: string; path: string }[];
    expect(issues.map((i) => i.code)).toEqual([
      'OMNI_CORE_UNKNOWN_PROP',
      'OMNI_CORE_BAD_COLOR',
      'OMNI_CORE_BAD_EASING',
      'OMNI_CORE_UNKNOWN_NODE_TYPE',
    ]);
    expect(issues.map((i) => i.path)).toEqual([
      'nodes.a.props.wdith',
      'nodes.b.props.fill',
      'nodes.c.props.x.easing',
      'nodes.d.type',
    ]);
  });

  it('flags animation objects with an unknown kind', () => {
    expect(errorOf(() => comp([rect({ x: { kind: 'tweeen' } as never })])).message).toContain('Did you mean "tween"?');
  });

  it('keeps constant objects that have a kind key when wrapped in constant()', () => {
    const ir = comp([rect({ id: 'r', meta: { note: 'x' }, fill: constant('#ff0000') as never })]);
    expect(leaf(evaluate(ir, 0), 'r')).toBeDefined();
  });
});

describe('nest()', () => {
  const lowerThird = composition({
    id: 'lower-third',
    width: 400,
    height: 100,
    fps: 30,
    duration: 2,
    anchors: { name: { kind: 'marker', ref: 'name', time: 0.5 } },
    assets: { logo: { kind: 'image', src: 'logo.png', width: 10, height: 10 } },
    children: [
      rect({ id: 'bar', fill: '#fff', x: tween(0, 100, { start: at('name'), duration: 1, easing: 'linear' }) }),
      rect({ id: 'tag', fill: '#000', x: (ctx: ExprContext) => ctx.anchors.time('name') * 10 }),
    ],
  });

  it('prefixes the node ids that layout relations name, and leaves frame, safe and parent alone', () => {
    const inner = composition({
      id: 'laid-out',
      width: 400,
      height: 100,
      fps: 30,
      duration: 1,
      check: false,
      children: [
        rect({ id: 'card', fill: '#fff', width: 100, height: 40 }),
        {
          ...rect({ id: 'label', fill: '#000', width: 50, height: 20 }),
          layout: { centerIn: 'card', below: { to: 'card', margin: 4 }, inside: 'frame' },
        },
      ],
    });
    const ir = comp([nest(inner, { id: 'n' })]);
    expect(ir.nodes['n/label']?.layout).toEqual({
      centerIn: 'n/card',
      below: { to: 'n/card', margin: 4 },
      inside: 'frame',
    });
  });

  it('inlines a composition with prefixed ids, its own timeline and clip', () => {
    const ir = comp([nest(lowerThird, { id: 'lt', start: 3, x: 10, y: 20 })]);
    expect(ir.nodes.lt?.children).toEqual(['lt/root']);
    expect(ir.nodes['lt/root']?.children).toEqual(['lt/bar', 'lt/tag']);
    expect(ir.anchors['lt/name']).toMatchObject({ scope: 'lt', time: 0.5 });
    expect(ir.assets.logo?.src).toBe('logo.png');
    // Before its start, and after its 2 s, the nested composition is hidden.
    expect(xAt(ir, 'lt/bar', 2.9)).toBeUndefined();
    expect(xAt(ir, 'lt/bar', 5.1)).toBeUndefined();
    // Inner time 1.0 (outer 4.0): the bar is half way through its tween, offset by the nest position.
    expect(xAt(ir, 'lt/bar', 4)).toBe(10 + 50);
    // Expressions keep using inner anchor names.
    expect(xAt(ir, 'lt/tag', 4)).toBe(10 + 5);
    const begin = evaluate(ir, 4).ops.find((op) => op.op === 'begin');
    expect(begin).toMatchObject({ id: 'lt', clip: { shape: 'rect', x: 0, y: 0, width: 400, height: 100 } });
  });

  it('plays nested time at a rate and can be nested twice', () => {
    const ir = comp([nest(lowerThird, { id: 'a', rate: 2 }), nest(lowerThird, { id: 'b', start: 1 })]);
    // a: inner time 2 * t; at t = 0.5 inner time is 1.0.
    expect(xAt(ir, 'a/bar', 0.5)).toBe(50);
    expect(xAt(ir, 'a/bar', 1)).toBeUndefined();
    expect(xAt(ir, 'b/bar', 2)).toBe(50);
  });

  it('round-trips through JSON', () => {
    const ir = comp([nest(lowerThird, { id: 'lt' })]);
    expect(serialize(parse(serialize(ir)))).toBe(serialize(ir));
  });

  it('rejects asset clashes', () => {
    const clash = { logo: { kind: 'image', src: 'other.png', width: 10, height: 10 } };
    expect(errorOf(() => comp([nest(lowerThird, { id: 'lt' })], { assets: clash })).code).toBe(
      'OMNI_CORE_NEST_CONFLICT',
    );
  });

  it('supports remapped nested time', () => {
    const ir = comp([
      nest(lowerThird, {
        id: 'lt',
        time: [
          {
            op: 'remap',
            frames: keyframes([
              [0, 1.5],
              [1, 1.5],
            ]).frames,
          },
        ],
        window: [0, 10],
      }),
    ]);
    expect(xAt(ir, 'lt/bar', 0.7)).toBe(100);
  });
});
