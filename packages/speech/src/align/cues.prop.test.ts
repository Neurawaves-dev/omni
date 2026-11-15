/**
 * P3: cues fire in script order, resolved times never decrease, and each cue
 * fires exactly once. P4: every resolved cue time lies inside its clip window
 * and the audio duration. Checked on the resolver with adversarial word
 * times, and end to end through narrate() with the fake provider.
 */
import { withPurityGuard } from '@omni/core/test-utils';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkProperty } from '../../../core/test/property.ts';
import { narrationScript } from '../../test/arbitraries.ts';
import { checkAsyncProperty } from '../../test/property.ts';
import { fakeProvider } from '../fake/fake-provider.ts';
import { narrate } from '../narrate/narrate.ts';
import { narrationAnchors } from '../narrate/result.ts';
import { planScript } from '../script/plan.ts';
import { firedBetween, type ResolvedTimed, resolveTimed } from './resolve.ts';

/** Split [from, to) into back-to-back intervals at the given cut points. */
function intervals(from: number, to: number, cuts: readonly number[]): [number, number][] {
  const points = [from, ...cuts.map((c) => from + c * (to - from)).sort((a, b) => a - b), to];
  return points.slice(1).map((p, i) => [points[i] as number, p]);
}

function checkOrderAndFiring(resolved: readonly ResolvedTimed[], duration: number, cuts: readonly number[]): void {
  // Script order, never decreasing, unique ids.
  expect(resolved.map((r) => r.order)).toEqual(resolved.map((_, i) => i));
  for (let i = 1; i < resolved.length; i++) {
    expect(resolved[i]?.start).toBeGreaterThanOrEqual(resolved[i - 1]?.start as number);
  }
  expect(new Set(resolved.map((r) => r.id)).size).toBe(resolved.length);
  // Played as back-to-back intervals, each cue fires exactly once, in order.
  const fired = intervals(-1, duration + 1, cuts).flatMap(([a, b]) => firedBetween(resolved, a, b));
  expect(fired.map((r) => r.id)).toEqual(resolved.map((r) => r.id));
}

function checkInside(resolved: readonly ResolvedTimed[], duration: number): void {
  for (const r of resolved) {
    expect(r.start).toBeGreaterThanOrEqual(0);
    expect(r.end).toBeGreaterThanOrEqual(r.start);
    expect(r.end).toBeLessThanOrEqual(duration);
  }
}

const times = fc.array(
  fc.record({ start: fc.double({ min: -5, max: 40, noNaN: true }), end: fc.double({ min: -5, max: 40, noNaN: true }) }),
  { maxLength: 30 },
);
const cuts = fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { maxLength: 12 });

describe('P3 and P4 on the resolver', () => {
  it('orders, fires once and stays inside the audio for any word times, even unsorted ones', () => {
    checkProperty(
      fc.property(
        narrationScript,
        times,
        fc.double({ min: 0, max: 30, noNaN: true }),
        cuts,
        (ast, raw, duration, c) => {
          const plan = planScript(ast);
          const words = plan.words.map((_, i) => raw[i % Math.max(1, raw.length)] ?? { start: 0, end: 0 });
          const resolved = withPurityGuard(() => resolveTimed(plan.timed, words, duration));
          expect(resolved).toHaveLength(plan.timed.length);
          checkOrderAndFiring(resolved, duration, c);
          checkInside(resolved, duration);
        },
      ),
    );
  });
});

describe('P3 and P4 end to end with the fake provider', () => {
  it('narrated cues fire in order, once each, inside the clip window', async () => {
    const provider = fakeProvider({ audio: 'silent', sampleRate: 8000 });
    let spoken = 0;
    await checkAsyncProperty(
      fc.asyncProperty(narrationScript, fc.double({ min: 0, max: 20, noNaN: true }), cuts, async (ast, start, c) => {
        const plan = planScript(ast);
        const n = await narrate(ast, { provider, lang: 'en' });
        if (n.words.length > 0) spoken++;
        const timed = [...n.cues, ...n.marks].sort((a, b) => a.order - b.order);
        expect(timed).toHaveLength(plan.timed.length);
        checkOrderAndFiring(timed, n.duration, c);
        checkInside(timed, n.duration);
        // In the composition: inside the voice clip's window [start, start + duration].
        const anchors = narrationAnchors(n, { start });
        for (const t of timed) {
          const a = anchors[t.id];
          expect(a?.time).toBeGreaterThanOrEqual(start);
          expect(a?.end).toBeLessThanOrEqual(start + n.duration + 1e-9);
        }
      }),
    );
    expect(spoken).toBeGreaterThan(150);
  });
});
