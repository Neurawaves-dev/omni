/**
 * Property P9 (design section 22): mixing is deterministic, ducking never
 * raises music above its base, normalization hits the target within 0.5 LU
 * on reference signals, and no sample exceeds the true-peak ceiling. Each
 * property runs at least 200 cases, inside the purity guard.
 */
import { withPurityGuard } from '@omni/core/test-utils';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbGraph, makeClip } from '../../test/arbitraries.ts';
import { checkProperty, db, pinkNoise, sameBits, sine } from '../../test/helpers.ts';
import { synthTrack } from '../../test/signals.ts';
import type { AudioData } from '../buffer.ts';
import { SAMPLE_RATE } from '../constants.ts';
import { TruePeakLimiter } from '../dsp/limiter.ts';
import { channelTruePeak } from '../dsp/oversample.ts';
import type { AudioGraph } from '../graph/types.ts';
import { integratedLoudness } from '../loudness/meter.ts';
import { mix } from './mix.ts';

/**
 * True while OMNI_FC_PATH replays one shrunk case. The vacuity guards below
 * (most cases make sound, duck, or limit) count over a full run, so they are
 * skipped then, as checkProperty skips its run count.
 */
const replaying = process.env.OMNI_FC_PATH !== undefined;

describe('P9: mixing is deterministic', () => {
  it('mixes random graphs to identical bits twice, under the purity guard', () => {
    let nonSilent = 0;
    checkProperty(
      fc.property(arbGraph(), ({ graph, assets, duration, seed }) => {
        const options = { duration, assets, seed, measure: false } as const;
        const a = withPurityGuard(() => mix(graph, options));
        const b = withPurityGuard(() => mix(graph, options));
        expect(sameBits(a.audio, b.audio)).toBe(true);
        expect(a.frames).toBe(Math.round(duration * SAMPLE_RATE));
        for (const c of a.audio.channels) for (const v of c) expect(Number.isFinite(v)).toBe(true);
        if (a.audio.channels.some((c) => c.some((v) => v !== 0))) nonSilent++;
      }),
    );
    // Guard against a vacuous pass: most random graphs make sound.
    if (!replaying) expect(nonSilent).toBeGreaterThan(100);
  });
});

/** Music (a looped clip or synth notes) with a voice on the sidechain, ducked or not. */
function duckGraph(spec: {
  ducked: boolean;
  amount: number;
  threshold: number;
  attack: number;
  release: number;
  hold: number;
  voiceStart: number;
}): AudioGraph {
  return {
    version: 1,
    nodes: {
      music: { id: 'music', kind: 'clip', asset: 'music', loop: true },
      // The unducked graph has no sidechain, so it plays the music alone.
      ...(spec.ducked
        ? {
            voice: { id: 'voice', kind: 'clip', asset: 'voice', start: spec.voiceStart },
            duck: {
              id: 'duck',
              kind: 'duck',
              inputs: ['music'],
              sidechain: 'voice',
              amount: spec.amount,
              threshold: spec.threshold,
              attack: spec.attack,
              release: spec.release,
              hold: spec.hold,
            },
          }
        : {}),
      out: { id: 'out', kind: 'bus', inputs: [spec.ducked ? 'duck' : 'music'] },
    },
    output: 'out',
  };
}

describe('P9: ducking never raises music above its base', () => {
  it('keeps every ducked sample at or below the unducked one, for random music, voices and settings', () => {
    let ducked = 0;
    // Integer grids: fc.double favors values near zero, which would make most cases duck by nothing.
    const scaled = (min: number, max: number, step: number) =>
      fc.integer({ min: Math.round(min / step), max: Math.round(max / step) }).map((v) => v * step);
    checkProperty(
      fc.property(
        fc.record({
          musicSeed: fc.integer({ min: 0, max: 10_000 }),
          voiceSeed: fc.integer({ min: 0, max: 10_000 }),
          voiceStart: scaled(0, 0.3, 0.001),
          amount: scaled(0, 40, 0.1),
          threshold: scaled(-70, -3, 0.5),
          attack: scaled(0.001, 0.3, 0.001),
          release: scaled(0.01, 1, 0.01),
          hold: scaled(0, 0.3, 0.01),
        }),
        (s) => {
          const assets = { music: makeClip(s.musicSeed, 0.2, true), voice: makeClip(s.voiceSeed, 0.25, false) };
          const options = { duration: 0.5, assets, measure: false, master: false } as const;
          const base = mix(duckGraph({ ...s, ducked: false }), options).audio;
          const out = withPurityGuard(() => mix(duckGraph({ ...s, ducked: true }), options).audio);
          let lower = false;
          for (let c = 0; c < 2; c++) {
            const b = base.channels[c] as Float32Array;
            const o = out.channels[c] as Float32Array;
            for (let i = 0; i < b.length; i++) {
              const bi = Math.abs(b[i] as number);
              const oi = Math.abs(o[i] as number);
              if (oi > bi) expect.fail(`sample ${i} of channel ${c} rose from ${bi} to ${oi}`);
              if (oi < bi * 0.99) lower = true;
            }
          }
          if (lower) ducked++;
        },
      ),
    );
    if (!replaying) expect(ducked).toBeGreaterThan(100);
  });
});

/** Reference signals: sines, pink noise and slices of the synth track, at random levels. */
const TRACK = synthTrack(6);
function referenceSignal(kind: number, seed: number, level: number): AudioData {
  if (kind === 0) {
    return sine({ frequency: 60 + (seed % 9000), dbfs: level, seconds: 2, fade: 0.01 });
  }
  if (kind === 1) return pinkNoise({ seed, seconds: 2, gainDb: level + 12 });
  const start = (seed % 3) * SAMPLE_RATE;
  const g = 10 ** ((level + 14) / 20);
  return {
    sampleRate: SAMPLE_RATE,
    channels: TRACK.channels.map((c) => c.slice(start, start + 2 * SAMPLE_RATE).map((v) => v * g)),
  };
}

describe('P9: normalization hits the target within 0.5 LU on reference signals', () => {
  it('normalizes random reference signals to random targets, with true peaks under the ceiling', () => {
    checkProperty(
      fc.property(
        fc.record({
          kind: fc.integer({ min: 0, max: 2 }),
          seed: fc.integer({ min: 0, max: 100_000 }),
          level: fc.double({ min: -40, max: -6, noNaN: true }),
          target: fc.double({ min: -30, max: -12, noNaN: true }),
          ceiling: fc.double({ min: -3, max: -1, noNaN: true }),
        }),
        ({ kind, seed, level, target, ceiling }) => {
          const signal = referenceSignal(kind, seed, level);
          const graph: AudioGraph = {
            version: 1,
            nodes: { ref: { id: 'ref', kind: 'clip', asset: 'ref' }, out: { id: 'out', kind: 'bus', inputs: ['ref'] } },
            output: 'out',
            master: { normalize: { target }, limiter: { ceiling } },
          };
          const report = withPurityGuard(() => mix(graph, { duration: 2, assets: { ref: signal }, measure: false }));
          const loudness = integratedLoudness(report.audio);
          expect(Math.abs(loudness - target)).toBeLessThanOrEqual(0.5);
          expect(report.normalization?.reached).toBe(true);
          const peak = Math.max(...report.audio.channels.map(channelTruePeak));
          expect(db(peak)).toBeLessThanOrEqual(ceiling);
        },
      ),
    );
  });
});

describe('P9: no sample exceeds the true-peak ceiling', () => {
  const component = fc.oneof(
    fc.record({
      kind: fc.constant('sine' as const),
      frequency: fc.double({ min: 20, max: 23_000, noNaN: true }),
      level: fc.double({ min: -20, max: 12, noNaN: true }),
      phase: fc.double({ min: 0, max: 6.3, noNaN: true }),
    }),
    fc.record({
      kind: fc.constant('square' as const),
      frequency: fc.double({ min: 20, max: 5000, noNaN: true }),
      level: fc.double({ min: -20, max: 6, noNaN: true }),
      phase: fc.double({ min: 0, max: 1, noNaN: true }),
    }),
    fc.record({
      kind: fc.constant('noise' as const),
      seed: fc.integer({ min: 0, max: 1e6 }),
      level: fc.double({ min: -20, max: 12, noNaN: true }),
      start: fc.double({ min: 0, max: 1, noNaN: true }),
      length: fc.double({ min: 0, max: 1, noNaN: true }),
    }),
    fc.record({
      kind: fc.constant('impulse' as const),
      at: fc.double({ min: 0, max: 1, noNaN: true }),
      level: fc.double({ min: -6, max: 18, noNaN: true }),
    }),
  );

  type Part = typeof component extends fc.Arbitrary<infer T> ? T : never;

  /** Sum the parts into stereo (odd parts inverted on the right), limit in 128-frame blocks, and return the overshoot in dB. */
  function limitHot(parts: Part[], ceiling: number, release: number, seconds: number) {
    const n = Math.round(seconds * SAMPLE_RATE);
    const latency = TruePeakLimiter.latency;
    const l = new Float32Array(n + latency);
    const r = new Float32Array(n + latency);
    parts.forEach((p, k) => {
      const a = 10 ** (p.level / 20);
      if (p.kind === 'sine' || p.kind === 'square') {
        for (let i = 0; i < n; i++) {
          const s = Math.sin((2 * Math.PI * p.frequency * i) / SAMPLE_RATE + p.phase);
          const v = p.kind === 'sine' ? s : Math.sign(s);
          l[i] = (l[i] as number) + a * v;
          r[i] = (r[i] as number) + a * v * (k % 2 === 0 ? 1 : -1);
        }
      } else if (p.kind === 'noise') {
        const from = Math.floor(p.start * n);
        const to = Math.min(n, from + Math.floor(p.length * n));
        let x = p.seed;
        for (let i = from; i < to; i++) {
          x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
          const v = (x / 4294967296) * 2 - 1;
          l[i] = (l[i] as number) + a * v;
          r[i] = (r[i] as number) - a * v;
        }
      } else {
        const i = Math.min(n - 1, Math.floor(p.at * n));
        l[i] = (l[i] as number) + a;
        r[i] = (r[i] as number) + a * 0.5;
      }
    });
    const limiter = new TruePeakLimiter({ ceiling, release });
    withPurityGuard(() => {
      for (let at = 0; at < l.length; at += 128) {
        const len = Math.min(128, l.length - at);
        limiter.process(l.subarray(at, at + len), r.subarray(at, at + len), len);
      }
    });
    const peak = Math.max(channelTruePeak(l), channelTruePeak(r));
    const over = db(peak) - ceiling;
    if (over > 0)
      expect.fail(`true peak ${db(peak).toFixed(4)} dBTP is ${over.toFixed(4)} dB over the ceiling ${ceiling}`);
    return limiter.minGain < 0.99;
  }

  it('keeps the limiter output at or under the ceiling after 4x oversampling, for random hot signals', () => {
    let limited = 0;
    checkProperty(
      fc.property(
        fc.record({
          parts: fc.array(component, { minLength: 1, maxLength: 4 }),
          ceiling: fc.double({ min: -6, max: 0, noNaN: true }),
          release: fc.double({ min: 0.005, max: 0.5, noNaN: true }),
          seconds: fc.double({ min: 0.02, max: 0.15, noNaN: true }),
        }),
        ({ parts, ceiling, release, seconds }) => {
          if (limitHot(parts, ceiling, release, seconds)) limited++;
        },
      ),
    );
    if (!replaying) expect(limited).toBeGreaterThan(100);
  });

  it('holds at the fastest releases and lowest ceilings a limiter node accepts', () => {
    // The node's ranges (compile.ts): ceiling -24..0 dBTP, release from 1 ms. Fast releases
    // move the gain most inside a peak's interpolation window.
    let limited = 0;
    checkProperty(
      fc.property(
        fc.record({
          parts: fc.array(component, { minLength: 1, maxLength: 4 }),
          ceiling: fc.double({ min: -24, max: 0, noNaN: true }),
          release: fc.double({ min: 0.001, max: 0.005, noNaN: true }),
          seconds: fc.double({ min: 0.02, max: 0.15, noNaN: true }),
        }),
        ({ parts, ceiling, release, seconds }) => {
          if (limitHot(parts, ceiling, release, seconds)) limited++;
        },
      ),
    );
    if (!replaying) expect(limited).toBeGreaterThan(100);
  });
});
