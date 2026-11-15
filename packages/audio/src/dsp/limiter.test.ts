/**
 * The limiter's building blocks and the T6b regression. The true-peak
 * property itself (P9) is in src/mix/mix.prop.test.ts.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkProperty, db } from '../../test/helpers.ts';
import { SAMPLE_RATE } from '../constants.ts';
import { LIMITER_MARGIN_DB, SlidingMean, SlidingMin, SMOOTH, TruePeakLimiter } from './limiter.ts';
import { channelTruePeak } from './oversample.ts';

/**
 * Gains shaped like the limiter's requirement after the release: drops to a
 * random depth, then rises for a random number of samples (often longer than
 * a window, which is what broke the queue), with flat runs between.
 */
const gainSequence = fc
  .array(
    fc.record({
      depth: fc.double({ min: 0, max: 1, noNaN: true }),
      rise: fc.integer({ min: 0, max: 200 }),
      flat: fc.integer({ min: 0, max: 40 }),
      rate: fc.double({ min: 0.001, max: 0.5, noNaN: true }),
    }),
    { minLength: 1, maxLength: 12 },
  )
  .map((segments) => {
    const out: number[] = [];
    for (const s of segments) {
      let g = 1 - s.depth;
      for (let i = 0; i < s.flat; i++) out.push(g);
      for (let i = 0; i < s.rise; i++) {
        g += (1 - g) * s.rate;
        out.push(g);
      }
    }
    return out;
  });

describe('SlidingMin', () => {
  it('equals the brute-force minimum of the last `size` values, including rises longer than the window', () => {
    let longRises = 0;
    checkProperty(
      fc.property(fc.integer({ min: 1, max: 70 }), gainSequence, (size, values) => {
        const queue = new SlidingMin(size);
        let run = 0;
        let rose = false;
        values.forEach((v, i) => {
          run = i > 0 && v > (values[i - 1] as number) ? run + 1 : 0;
          if (run >= size) rose = true;
          // The window starts full of 1s, which never undercut gains <= 1.
          let expected = 1;
          for (let k = Math.max(0, i - size + 1); k <= i; k++) expected = Math.min(expected, values[k] as number);
          const got = queue.push(v);
          if (got !== expected) expect.fail(`size ${size}, push ${i}: minimum ${got}, expected ${expected}`);
        });
        if (rose) longRises++;
      }),
    );
    // Guard against a vacuous pass: many cases rise for a whole window (not counted when replaying one case).
    // At least 200 runs; one seed (1703477594) gives 44 long rises, so require 20 (10%) to stay seed-independent.
    if (process.env.OMNI_FC_PATH === undefined) expect(longRises).toBeGreaterThan(20);
  });

  it('keeps the minimum through a rise of exactly one window at power-of-two sizes (the T6b bug)', () => {
    for (const size of [2, 4, 8, 16, 32, 64]) {
      const queue = new SlidingMin(size);
      // size + 1 rising values: the first leaves the window only on the last push.
      for (let i = 0; i < size; i++) expect(queue.push(0.5 + i / 1000)).toBe(0.5);
      expect(queue.push(0.9)).toBe(0.5 + 1 / 1000);
    }
  });
});

describe('gain smoothing', () => {
  it('never puts the gain above the requirement 2 * (SMOOTH - 1) samples earlier', () => {
    const delay = 2 * (SMOOTH - 1);
    checkProperty(
      fc.property(gainSequence, (values) => {
        const min1 = new SlidingMin(SMOOTH);
        const mean1 = new SlidingMean(SMOOTH);
        const min2 = new SlidingMin(SMOOTH);
        const mean2 = new SlidingMean(SMOOTH);
        // Trailing 1s let every requirement reach the output.
        const input = [...values, ...new Array<number>(delay).fill(1)];
        input.forEach((v, m) => {
          const gain = mean2.push(min2.push(mean1.push(min1.push(v))));
          if (m < delay) return;
          const required = input[m - delay] as number;
          // A box mean of values <= required stays <= required, up to the rounding of a running
          // 32-term sum (absolute, about 1e-14; -280 dB of gain).
          if (gain > required + 1e-12) expect.fail(`gain ${gain} at ${m} is above the requirement ${required}`);
        });
      }),
    );
  });
});

describe('TruePeakLimiter', () => {
  it('holds the ceiling on the T6b counterexample, with the first stage on its aim', () => {
    // P9's shrunk case for OMNI_FC_SEED=1703477594: a 0 dBFS sine at 288.906 Hz plus a
    // 0 dBFS square at 1023.622 Hz (the square inverted in the right channel), ceiling
    // 0 dBTP, 5 ms release, 1,557 samples. Before the fix its output reached +0.00000008
    // dBTP, after the first stage had let a peak through at +0.26 dBTP.
    const n = Math.round(0.03244791666666667 * SAMPLE_RATE);
    const latency = TruePeakLimiter.latency;
    const l = new Float32Array(n + latency);
    const r = new Float32Array(n + latency);
    for (let i = 0; i < n; i++) {
      const sine = Math.sin((2 * Math.PI * 288.9060787225381 * i) / SAMPLE_RATE);
      const square = Math.sign(Math.sin((2 * Math.PI * 1023.6220472440946 * i) / SAMPLE_RATE));
      l[i] = sine + square;
      r[i] = sine - square;
    }
    const limiter = new TruePeakLimiter({ ceiling: 0, release: 0.005 });
    limiter.process(l, r, l.length);
    const peak = db(Math.max(channelTruePeak(l), channelTruePeak(r)));
    expect(peak).toBeLessThanOrEqual(0);
    expect(peak).toBeLessThanOrEqual(-LIMITER_MARGIN_DB + 0.001);
    expect(limiter.minGain).toBeLessThan(0.5);
  });
});
