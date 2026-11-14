import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbComposition } from '../../test/arbitraries.ts';
import { checkProperty } from '../../test/property.ts';
import type { FrameState } from '../frame-state.ts';
import type { Composition } from '../ir/types.ts';
import { withPurityGuard } from '../test-utils/index.ts';
import { evaluate, evaluateFrame, prepare } from './evaluate.ts';

/** A deep copy that keeps expression functions, so the copy is equal but shares no objects. */
function cloneIR(ir: Composition): Composition {
  const copy = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(copy);
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, typeof v === 'function' ? v : copy(v)]));
    }
    return value;
  };
  return copy(ir) as Composition;
}

describe('P1: evaluate(ir, t) is pure', () => {
  it('gives deep-equal FrameStates for equal inputs, without the clock or unseeded randomness', () => {
    checkProperty(
      fc.property(
        arbComposition(),
        fc.array(fc.double({ min: -1, max: 6, noNaN: true }), { minLength: 1, maxLength: 3 }),
        (scenario, times) => {
          const { ir, drivers } = scenario;
          const clone = cloneIR(ir);
          const runs = withPurityGuard(() =>
            times.map((t) => {
              const prepared = prepare(ir);
              return [
                evaluate(ir, t, { drivers }),
                evaluate(clone, t, { drivers }),
                prepared.evaluate(t, { drivers }),
                prepared.evaluate(t, { drivers }),
              ];
            }),
          );
          for (const [a, ...rest] of runs) for (const b of rest) expect(b).toStrictEqual(a);
        },
      ),
    );
  });
});

describe('P2: sequential playback and random seeks agree', () => {
  it('gives the same state at a frame whether reached in order or by seeking (non-simulation nodes)', () => {
    checkProperty(
      fc.property(
        arbComposition(),
        fc.array(fc.integer({ min: 0, max: 72 }), { minLength: 2, maxLength: 10 }),
        (scenario, seeks) => {
          const { ir, drivers } = scenario;
          const last = Math.max(...seeks);
          const player = prepare(ir);
          const sequential: FrameState[] = [];
          for (let f = 0; f <= last; f++) sequential.push(player.evaluateFrame(f, { drivers }));
          const seeker = prepare(ir);
          for (const f of seeks) {
            expect(seeker.evaluateFrame(f, { drivers })).toStrictEqual(sequential[f]);
            expect(player.evaluateFrame(f, { drivers })).toStrictEqual(sequential[f]);
          }
          for (const f of [...seeks].reverse()) expect(evaluateFrame(ir, f, { drivers })).toStrictEqual(sequential[f]);
        },
      ),
    );
  });
});
