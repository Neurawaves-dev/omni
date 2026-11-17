import { describe, expect, it } from 'vitest';
import { cueClock, onsetClock } from '../../test/recorded.ts';
import { fakeProvider } from '../fake/fake-provider.ts';
import { narrate } from '../narrate/narrate.ts';
import { pairEdges, speechEdges } from './onsets.ts';

const RATE = 16_000;

/** Silence with bursts of noise-like sound at [start, end) seconds, and a click inside one pause. */
function bursts(spans: [number, number][], click?: number): Float32Array {
  const x = new Float32Array(RATE * 3);
  let seed = 7;
  for (const [a, b] of spans) {
    for (let i = Math.round(a * RATE); i < Math.round(b * RATE); i++) {
      seed = (seed * 1_103_515_245 + 12_345) >>> 0;
      x[i] = 0.4 * Math.sin(i * 0.3) + 0.1 * (seed / 2 ** 32 - 0.5);
    }
  }
  if (click !== undefined) x[Math.round(click * RATE)] = 0.1;
  return x;
}

describe('the onset clock', () => {
  it('finds starts after silences and ends before them, and ignores clicks and short dips', () => {
    const x = bursts(
      [
        [0.2, 0.6],
        [0.63, 0.9],
        [1.3, 1.8],
        [2.2, 2.5],
      ],
      1.1,
    );
    const e = speechEdges(x, RATE);
    expect(e.onsets.map((t) => Math.round(t * 1000))).toEqual([200, 1300, 2200]);
    expect(e.offsets.map((t) => Math.round(t * 1000))).toEqual([900, 1800, 2500]);
  });

  it('pairs expected times with edges one to one, in order, and leaves far ones out', () => {
    expect(pairEdges([0, 1, 2], [0.02, 2.05])).toEqual([0.02, null, 2.05]);
    expect(pairEdges([0, 1.5], [0.6, 1.4], { within: 0.5 })).toEqual([null, 1.4]);
    expect(pairEdges([], [1])).toEqual([]);
  });

  it('agrees with the fake voice, whose word times are exact, within 10 ms', async () => {
    const n = await narrate(
      '{show a}Every shape starts from a point. {show b}Two dots draw a line.{pause 0.3} {show c}Three make a triangle, {show d}four make a square.',
      { provider: fakeProvider({ sampleRate: RATE }), lang: 'en' },
    );
    const rows = onsetClock(n);
    expect(rows.map((r) => r.text)).toEqual(['Every', 'Two', 'Three', 'four']);
    for (const r of rows) expect(Math.abs(r.error)).toBeLessThanOrEqual(0.01);
    expect(cueClock(n).map((r) => r.cue)).toEqual(['cue-0', 'cue-1', 'cue-2', 'cue-3']);
  });
});
