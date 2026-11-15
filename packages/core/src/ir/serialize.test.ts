import { describe, expect, it } from 'vitest';
import { comp } from '../../test/helpers.ts';
import { at, tween } from '../builders/animate.ts';
import { group, image, rect } from '../builders/nodes.ts';
import { evaluate } from '../evaluate/evaluate.ts';
import type { ExprContext } from '../expr.ts';
import { hashIR, nodeHash, parse, serialize, subtreeHasExpressions, subtreeHash } from './serialize.ts';

const anchors = { w: { kind: 'word' as const, ref: 'w', time: 1 } };
const card = (id: string, start: number | ReturnType<typeof at> = 0) =>
  group({ id, children: [rect({ id: `${id}-box`, fill: '#fff', x: tween(0, 10, { start, duration: 1 }) })] });

describe('serialize and parse', () => {
  it('write canonical JSON and keep expression source, not functions', () => {
    const ir = comp([rect({ id: 'r', fill: '#fff', x: (ctx: ExprContext) => ctx.t * 2 })]);
    const text = serialize(ir);
    expect(text.startsWith('{"anchors":{}')).toBe(true);
    const parsed = parse(text);
    expect(parsed.nodes.r?.props.x).toEqual({ kind: 'expr', lang: 'ts', src: '(ctx) => ctx.t * 2' });
    expect(Object.isFrozen(parsed.nodes.r)).toBe(true);
    expect(() => evaluate(parsed, 0)).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_EXPR_UNBOUND' }));
  });

  it('parse validates', () => {
    expect(() => parse('[]')).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_INVALID_IR' }));
    expect(() => parse('{')).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_PARSE' }));
    const json = JSON.parse(serialize(comp([rect({ id: 'r' })])));
    json.nodes.r.props.opacity = 'half';
    expect(() => parse(JSON.stringify(json))).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_BAD_VALUE' }));
    json.nodes.r.props.opacity = 1;
    json.nodes.root.children.push('ghost');
    expect(() => parse(JSON.stringify(json))).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_UNKNOWN_NODE' }));
  });
});

describe('hashes', () => {
  it('hashIR changes with any content change', () => {
    expect(hashIR(comp([card('a')]))).toBe(hashIR(comp([card('a')])));
    expect(hashIR(comp([card('a')]))).not.toBe(hashIR(comp([card('a', 0.5)])));
    expect(hashIR(comp([card('a')]))).toMatch(/^[0-9a-f]{64}$/);
  });

  it('subtree hashes ignore siblings but see their own content', () => {
    const one = comp([card('a'), card('b')]);
    const two = comp([card('a'), card('b', 2)]);
    expect(subtreeHash(one, 'a')).toBe(subtreeHash(two, 'a'));
    expect(subtreeHash(one, 'b')).not.toBe(subtreeHash(two, 'b'));
    expect(nodeHash(one, 'a')).toBe(nodeHash(two, 'a'));
  });

  it('subtree hashes see referenced anchors, ancestor time ops and the seed', () => {
    const base = comp([card('a', at('w'))], { anchors });
    const moved = comp([card('a', at('w'))], { anchors: { w: { ...anchors.w, time: 2 } } });
    expect(subtreeHash(base, 'a')).not.toBe(subtreeHash(moved, 'a'));
    const shifted = comp([group({ id: 'outer', time: [{ op: 'shift', by: 1 }], children: [card('a', at('w'))] })], {
      anchors,
    });
    expect(subtreeHash(shifted, 'a')).not.toBe(subtreeHash(base, 'a'));
    expect(subtreeHash(comp([card('a')], { seed: 1 }), 'a')).not.toBe(subtreeHash(comp([card('a')], { seed: 2 }), 'a'));
  });

  it('subtrees with expressions include the whole composition, and report it', () => {
    const live = (other: number) =>
      comp([
        rect({ id: 'e', fill: '#fff', x: (ctx: ExprContext) => ctx.prop('o', 'x') as number }),
        rect({ id: 'o', x: other }),
      ]);
    expect(subtreeHasExpressions(live(1), 'e')).toBe(true);
    expect(subtreeHasExpressions(live(1), 'o')).toBe(false);
    expect(subtreeHash(live(1), 'e')).not.toBe(subtreeHash(live(2), 'e'));
  });

  it('subtree hashes include the assets they use', () => {
    const withAsset = (src: string) =>
      comp([image({ id: 'i', asset: 'a', width: 10, height: 10 })], { assets: { a: { kind: 'image', src } } });
    expect(subtreeHash(withAsset('a.png'), 'i')).not.toBe(subtreeHash(withAsset('b.png'), 'i'));
  });
});
