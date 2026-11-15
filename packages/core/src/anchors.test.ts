import { describe, expect, it } from 'vitest';
import { comp, xAt } from '../test/helpers.ts';
import { anchorTable, resolveAnchors, resolveTimeRef } from './anchors.ts';
import { at, keyframes, tween } from './builders/animate.ts';
import { group, rect } from './builders/nodes.ts';
import { delay } from './builders/time.ts';
import type { OmniError } from './errors.ts';
import { evaluate } from './evaluate/evaluate.ts';
import type { ExprContext } from './expr.ts';
import type { Anchor } from './ir/types.ts';

const anchors: Record<string, Omit<Anchor, 'id'>> = {
  area: { kind: 'word', ref: 'area', time: 2, end: 2.5 },
  drop: { kind: 'beat', ref: '4', time: 3 },
  later: { kind: 'word', ref: 'later' },
};

function errorOf(fn: () => unknown): OmniError {
  try {
    fn();
  } catch (error) {
    return error as OmniError;
  }
  throw new Error('expected an error');
}

describe('anchor table and TimeRef resolution', () => {
  const table = anchorTable({
    anchors: Object.fromEntries(Object.entries(anchors).map(([id, a]) => [id, { ...a, id }])),
  });
  const identity = (_scope: string | null, t: number) => t;

  it('resolves numbers and anchor edges with offsets', () => {
    expect(resolveTimeRef(1.5, table, identity)).toBe(1.5);
    expect(resolveTimeRef({ anchor: 'area' }, table, identity)).toBe(2);
    expect(resolveTimeRef({ anchor: 'area', edge: 'end' }, table, identity)).toBe(2.5);
    expect(resolveTimeRef({ anchor: 'area', offset: -0.25 }, table, identity)).toBe(1.75);
    expect(resolveTimeRef({ anchor: 'drop', edge: 'end' }, table, identity)).toBe(3);
  });

  it('throws OMNI_CORE_UNRESOLVED_ANCHOR with a fix hint for anchors without a time', () => {
    const error = errorOf(() => resolveTimeRef({ anchor: 'later' }, table, identity, 'nodes.x.props.y'));
    expect(error.code).toBe('OMNI_CORE_UNRESOLVED_ANCHOR');
    expect(error.hint).toContain('resolveAnchors');
    expect(error.hint).toContain('speech alignment');
    expect(error.path).toBe('nodes.x.props.y');
    expect(error.docAnchor).toBe('docs/agents/errors.md#omni_core_unresolved_anchor');
  });

  it('throws OMNI_CORE_UNKNOWN_ANCHOR with a suggestion for undeclared anchors', () => {
    const error = errorOf(() => resolveTimeRef({ anchor: 'aera' }, table, identity));
    expect(error.code).toBe('OMNI_CORE_UNKNOWN_ANCHOR');
    expect(error.message).toContain('Did you mean "area"?');
  });
});

describe('anchors in compositions', () => {
  it('drive keyframes, tweens and windows', () => {
    const node = rect({
      id: 'eq',
      fill: '#fff',
      window: [at('area'), 10],
      x: tween(0, 100, { start: at('area', { edge: 'end' }), duration: 1, easing: 'linear' }),
      y: keyframes([[at('drop'), 50]]),
    });
    const ir = comp([node], { anchors });
    expect(xAt(ir, 'eq', 1.9)).toBeUndefined();
    expect(xAt(ir, 'eq', 2.2)).toBe(0);
    expect(xAt(ir, 'eq', 3)).toBe(50);
  });

  it('map composition-time anchors into nested local timelines', () => {
    const node = rect({ id: 'n', fill: '#fff', x: tween(0, 10, { start: at('area'), duration: 1, easing: 'linear' }) });
    const ir = comp([group({ id: 'g', time: [{ op: 'rate', rate: 2 }], children: [node] })], { anchors });
    // Composition time 2 is local time 4 inside g; the tween starts there.
    expect(xAt(ir, 'n', 2)).toBe(0);
    expect(xAt(ir, 'n', 2.25)).toBe(5);
  });

  it('are seen by expressions in local time', () => {
    const node = rect({ id: 'n', fill: '#fff', x: (ctx: ExprContext) => ctx.anchors.time('area', 'end') });
    const ir = comp([delay(node, 1)], { anchors });
    expect(xAt(ir, 'n', 0)).toBe(1.5);
    const missing = rect({ id: 'm', fill: '#fff', x: (ctx: ExprContext) => ctx.anchors.time('later') });
    expect(() => evaluate(comp([missing], { anchors }), 0)).toThrowError(
      expect.objectContaining({ code: 'OMNI_CORE_UNRESOLVED_ANCHOR' }),
    );
  });

  it('fail at build time when unresolved, whatever the evaluation time', () => {
    const node = rect({ fill: '#fff', x: tween(0, 1, { start: at('later'), duration: 1 }) });
    expect(() => comp([node], { anchors })).toThrowError(
      expect.objectContaining({ code: 'OMNI_CORE_UNRESOLVED_ANCHOR' }),
    );
  });

  it('scoped anchors are only usable inside their scope', () => {
    const scoped = { s: { kind: 'marker' as const, ref: 's', time: 1, scope: 'g' } };
    const inside = rect({ id: 'n', fill: '#fff', x: tween(0, 10, { start: at('s'), duration: 1, easing: 'linear' }) });
    const ir = comp([group({ id: 'g', time: [{ op: 'shift', by: 2 }], children: [inside] })], { anchors: scoped });
    // s is at local time 1 of g, which is composition time 3.
    expect(xAt(ir, 'n', 3.5)).toBe(5);
    const outside = rect({ fill: '#fff', x: tween(0, 1, { start: at('s'), duration: 1 }) });
    expect(() => comp([group({ id: 'g' }), outside], { anchors: scoped })).toThrowError(
      expect.objectContaining({ code: 'OMNI_CORE_ANCHOR_SCOPE' }),
    );
  });
});

describe('resolveAnchors', () => {
  it('fills times through resolver hooks, one per kind', async () => {
    const node = rect({
      id: 'n',
      fill: '#fff',
      x: tween(0, 10, { start: at('later'), duration: 1, easing: 'linear' }),
    });
    const ir = comp([], { anchors });
    const seen: string[] = [];
    const resolved = await resolveAnchors(ir, {
      word: async (anchor) => {
        seen.push(anchor.id);
        return { time: 4, end: 4.4 };
      },
    });
    expect(seen).toEqual(['later']);
    expect(resolved.anchors.later).toEqual({ id: 'later', kind: 'word', ref: 'later', time: 4, end: 4.4 });
    expect(resolved.anchors.area?.time).toBe(2);
    expect(Object.isFrozen(resolved)).toBe(true);
    const built = comp([node], { anchors: resolved.anchors });
    expect(xAt(built, 'n', 4.5)).toBe(5);
  });

  it('leaves anchors unresolved when no resolver places them', async () => {
    const ir = comp([], { anchors });
    const resolved = await resolveAnchors(ir, { beat: () => undefined });
    expect(resolved.anchors.later?.time).toBeUndefined();
  });

  it('rejects non-finite resolver results', async () => {
    const ir = comp([], { anchors });
    await expect(resolveAnchors(ir, { word: () => ({ time: Number.NaN }) })).rejects.toMatchObject({
      code: 'OMNI_CORE_BAD_TIME',
    });
  });
});
