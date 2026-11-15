import { describe, expect, it } from 'vitest';
import { tween } from '../builders/animate.ts';
import { composition } from '../builders/composition.ts';
import { rect } from '../builders/nodes.ts';
import { OmniError } from '../errors.ts';
import type { RectOp } from '../frame-state.ts';
import { createRegistry } from '../registry.ts';
import { withPurityGuard } from '../test-utils/purity.ts';
import { prepare } from './evaluate.ts';
import type { LayoutPass, LayoutSolution } from './layout-pass.ts';

/** A toy pass: "b" sits 100 px right of "a" and takes a's width; it reports what it read. */
function follower(calls: { n: number }): LayoutPass {
  return {
    prepare(plan) {
      if (!plan.nodes.has('b')) return null;
      const a = plan.nodes.get('a');
      if (a === undefined) throw new OmniError('OMNI_CORE_UNKNOWN_NODE', 'The toy pass needs "a".');
      return {
        owns: new Map([['b', new Set(['x', 'width'])]]),
        solve(reader): LayoutSolution & { shownA: boolean } {
          calls.n++;
          const x = (reader.authored(a, 'x') as number) + 100;
          const width = reader.authored(a, 'width') as number;
          return { values: new Map([['b', { x, width }]]), shownA: reader.shown(a) };
        },
      };
    },
  };
}

function scene(registry: ReturnType<typeof createRegistry>) {
  return composition({
    id: 'toy',
    width: 400,
    height: 200,
    fps: 10,
    duration: 2,
    registry,
    children: [
      rect({ id: 'a', x: tween(0, 100, { duration: 1, easing: 'linear' }), width: 40, window: [0, 1.5], fill: '#fff' }),
      rect({ id: 'b', y: 50, height: 10, fill: '#fff' }),
    ],
  });
}

const rectOf = (ops: readonly { op: string; id: string }[], id: string): RectOp =>
  ops.find((o) => o.id === id) as unknown as RectOp;

describe('layout pass hook', () => {
  it('sets owned props from the solution, once per frame, and follows animated inputs', () => {
    const registry = createRegistry();
    const calls = { n: 0 };
    registry.setLayoutPass(follower(calls));
    const prepared = prepare(scene(registry), { registry });
    const at = (t: number) => withPurityGuard(() => prepared.evaluate(t));
    const b0 = rectOf(at(0).ops, 'b');
    expect(b0.matrix[4]).toBe(100);
    expect(b0.rect.width).toBe(40);
    expect(calls.n).toBe(1);
    expect(rectOf(at(0.5).ops, 'b').matrix[4]).toBeCloseTo(150, 9);
    expect(rectOf(at(1).ops, 'b').matrix[4]).toBe(200);
    expect(calls.n).toBe(3);
  });

  it('reports through layoutAt, with shown() following windows', () => {
    const registry = createRegistry();
    registry.setLayoutPass(follower({ n: 0 }));
    const prepared = prepare(scene(registry), { registry });
    const early = prepared.layoutAt(1) as LayoutSolution & { shownA: boolean };
    const late = prepared.layoutAt(1.6) as LayoutSolution & { shownA: boolean };
    expect(early.shownA).toBe(true);
    expect(late.shownA).toBe(false);
    expect(early.values.get('b')).toEqual({ x: 200, width: 40 });
  });

  it('returns null from layoutAt and leaves props alone when the pass does not apply', () => {
    const registry = createRegistry();
    registry.setLayoutPass(follower({ n: 0 }));
    const ir = composition({ id: 'plain', width: 10, height: 10, fps: 1, duration: 1, registry, children: [] });
    expect(prepare(ir, { registry }).layoutAt(0)).toBeNull();
  });

  it('turns prepare errors into composition errors', () => {
    const registry = createRegistry();
    registry.setLayoutPass(follower({ n: 0 }));
    expect(() =>
      composition({ id: 'bad', width: 10, height: 10, fps: 1, duration: 1, registry, children: [rect({ id: 'b' })] }),
    ).toThrow(/needs "a"/);
  });

  it('detects a cycle when solving reads a laid-out prop', () => {
    const registry = createRegistry();
    registry.setLayoutPass({
      prepare(plan) {
        const b = plan.nodes.get('b');
        if (b === undefined) return null;
        return {
          owns: new Map([['b', new Set(['x'])]]),
          solve(reader) {
            return { values: new Map([['b', { x: (reader.authored(b, 'width') as number) + 1 }]]) };
          },
        };
      },
    });
    const ir = composition({
      id: 'cycle',
      width: 10,
      height: 10,
      fps: 1,
      duration: 1,
      registry,
      children: [rect({ id: 'b', width: (ctx) => ctx.prop('b', 'x') as number })],
    });
    expect(() => prepare(ir, { registry }).evaluate(0)).toThrow(/while solving layout/);
  });

  it('refuses a second, different pass', () => {
    const registry = createRegistry();
    const pass = follower({ n: 0 });
    registry.setLayoutPass(pass);
    registry.setLayoutPass(pass);
    expect(() => registry.setLayoutPass(follower({ n: 0 }))).toThrow(/already installed/);
  });
});
