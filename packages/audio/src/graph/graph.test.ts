import { anchorTable, at, composition, keyframes, type OmniError, spring, tween } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { makeClip } from '../../test/arbitraries.ts';
import { db, sameBits } from '../../test/helpers.ts';
import { SAMPLE_RATE } from '../constants.ts';
import { TruePeakLimiter } from '../dsp/limiter.ts';
import { mix, mixComposition } from '../mix/mix.ts';
import { audioGraph, bus, clip, duck, eq, fade, gain, limiter, pan, sfx, synth, voice } from './builders.ts';
import { compileGraph, validateGraph } from './compile.ts';
import { compileParam } from './params.ts';
import type { AudioGraph, AudioNode } from './types.ts';
import { isEmptyAudio } from './validate.ts';

const codes = (issues: OmniError[]) => issues.map((i) => `${i.code} ${i.path ?? ''}`);

describe('audioGraph builder', () => {
  it('builds plain JSON that a composition stores', () => {
    const graph = audioGraph({
      nodes: [
        synth({ id: 'pop', recipe: 'pop', start: at('beat-1') }),
        clip({
          id: 'bed',
          asset: 'music',
          gain: keyframes([
            [0, -30],
            [2, -6],
          ]),
        }),
        bus({ id: 'master', inputs: ['pop', 'bed'] }),
      ],
      output: 'master',
      master: { normalize: { platform: 'youtube' } },
    });
    expect(graph).toEqual({
      version: 1,
      nodes: {
        pop: { id: 'pop', kind: 'synth', recipe: 'pop', start: { anchor: 'beat-1' } },
        bed: {
          id: 'bed',
          kind: 'clip',
          asset: 'music',
          gain: {
            kind: 'keyframes',
            frames: [
              { at: 0, value: -30 },
              { at: 2, value: -6 },
            ],
          },
        },
        master: { id: 'master', kind: 'bus', inputs: ['pop', 'bed'] },
      },
      output: 'master',
      master: { normalize: { platform: 'youtube' } },
    });
    const ir = composition({
      id: 'c',
      width: 10,
      height: 10,
      fps: 30,
      duration: 1,
      audio: graph,
      anchors: { 'beat-1': { kind: 'beat', ref: '1', time: 0.5 } },
      children: [],
    });
    expect(ir.audio).toEqual(graph);
    expect(isEmptyAudio(ir.audio)).toBe(false);
    expect(isEmptyAudio({})).toBe(true);
  });

  it('throws every structural problem at once: unknown kinds, inputs, outputs, cycles, unused nodes', () => {
    const attempt = (graph: { nodes: AudioNode[]; output: string }) => {
      try {
        audioGraph(graph);
        return [];
      } catch (error) {
        const issues = ((error as OmniError).details?.issues ?? []) as { code: string; path: string }[];
        return issues.map((i) => `${i.code} ${i.path}`);
      }
    };
    expect(
      attempt({
        nodes: [
          bus({ id: 'a', inputs: ['b'] }),
          bus({ id: 'b', inputs: ['a'] }),
          bus({ id: 'out', inputs: ['a', 'pops'] }),
          { id: 'x', kind: 'shimmer' } as never,
        ],
        output: 'out',
      }),
    ).toEqual(['OMNI_AUDIO_UNKNOWN_NODE audio.nodes.out.inputs[1]', 'OMNI_AUDIO_UNKNOWN_KIND audio.nodes.x.kind']);
    expect(attempt({ nodes: [bus({ id: 'a', inputs: ['b'] }), bus({ id: 'b', inputs: ['a'] })], output: 'a' })).toEqual(
      ['OMNI_AUDIO_CYCLE audio.nodes.a'],
    );
    expect(
      attempt({
        nodes: [synth({ id: 's', recipe: 'pop' }), synth({ id: 't', recipe: 'pip' }), bus({ id: 'o', inputs: ['s'] })],
        output: 'o',
      }),
    ).toEqual(['OMNI_AUDIO_UNUSED_NODE audio.nodes.t', 'OMNI_AUDIO_UNKNOWN_PRESET audio.nodes.t.recipe']);
    expect(attempt({ nodes: [synth({ id: 's', recipe: 'pop' })], output: 'master' })).toEqual([
      'OMNI_AUDIO_UNKNOWN_NODE audio.output',
    ]);
    expect(
      attempt({ nodes: [synth({ id: 's', recipe: 'pop', gain: ((c: unknown) => c) as never })], output: 's' }),
    ).toEqual(['OMNI_AUDIO_BAD_PARAM audio.nodes.s.gain']);
  });

  it('makes palette sound effects', () => {
    const node = sfx('appear', at('beat-4'), { id: 'pop-4', gain: -3 });
    expect(node).toMatchObject({ kind: 'synth', recipe: 'pop', start: { anchor: 'beat-4' }, gain: -3, pitch: 0 });
  });
});

describe('validation while compiling', () => {
  const base = (nodes: AudioGraph['nodes'], master?: AudioGraph['master']): AudioGraph => ({
    version: 1,
    nodes,
    output: 'out',
    ...(master === undefined ? {} : { master }),
  });

  it('reports bad params, unknown assets, unresolved anchors and bad master settings with paths', () => {
    const graph = base(
      {
        s: { id: 's', kind: 'synth', recipe: 'pop', start: { anchor: 'nowhere' }, gain: 40 },
        c: { id: 'c', kind: 'clip', asset: 'missing' },
        e: { id: 'e', kind: 'eq', inputs: ['s'], bands: [{ type: 'bandpas' as never, frequency: 50_000 }] },
        out: { id: 'out', kind: 'bus', inputs: ['e', 'c'], pan: { kind: 'expr', lang: 'ts', src: 'x' } as never },
      },
      { normalize: { platform: 'spotfy' } },
    );
    const issues = validateGraph(graph, { duration: 1, anchors: { b: { id: 'b', kind: 'beat', ref: '0', time: 1 } } });
    expect(codes(issues)).toEqual(['OMNI_AUDIO_UNKNOWN_PLATFORM audio.master.normalize.platform']);
    const fixed = { ...graph, master: { normalize: { target: -14 } } };
    expect(codes(validateGraph(fixed, { duration: 1 }))).toEqual([
      'OMNI_CORE_UNKNOWN_ANCHOR audio.nodes.s.start',
      'OMNI_AUDIO_BAD_PARAM audio.nodes.s.gain',
      'OMNI_AUDIO_BAD_PARAM audio.nodes.e.bands[0].type',
      'OMNI_AUDIO_BAD_PARAM audio.nodes.e.bands[0].frequency',
      'OMNI_AUDIO_UNKNOWN_ASSET audio.nodes.c.asset',
      'OMNI_AUDIO_BAD_PARAM audio.nodes.out.pan',
    ]);
    expect(() => compileGraph(fixed, { duration: 1 })).toThrowError(
      expect.objectContaining({ code: 'OMNI_CORE_UNKNOWN_ANCHOR' }),
    );
  });

  it('refuses anchors scoped to a node, since audio runs in composition time', () => {
    const graph = base({
      s: { id: 's', kind: 'synth', recipe: 'pop', start: { anchor: 'w' } },
      out: { id: 'out', kind: 'bus', inputs: ['s'] },
    });
    const issues = validateGraph(graph, {
      duration: 1,
      anchors: { w: { id: 'w', kind: 'word', ref: 'hi', time: 0.2, scope: 'intro' } },
    });
    expect(codes(issues)).toEqual(['OMNI_AUDIO_BAD_PARAM audio.nodes.s.start']);
  });
});

describe('automation', () => {
  const ctx = (anchors = {}) => ({ table: anchorTable({ anchors }), drivers: {}, issues: [] as OmniError[] });
  const range = { min: -120, max: 24 };

  it('evaluates keyframes, tweens and springs from core, with anchors', () => {
    const c = ctx({ go: { id: 'go', kind: 'marker', ref: 'go', time: 1 } });
    const k = compileParam(
      keyframes([
        [at('go'), 0],
        [2, -12, 'linear'],
      ]),
      c,
      'p',
      range,
      0,
    );
    expect(k.at(0.5)).toBe(0);
    expect(k.at(1.5)).toBeCloseTo(-6, 9);
    expect(k.at(9)).toBe(-12);
    const t = compileParam(tween(-60, 0, { start: 1, duration: 2, easing: 'linear' }), c, 'p', range, 0);
    expect(t.at(2)).toBeCloseTo(-30, 9);
    const s = compileParam(spring(0, -10, { start: 0, duration: 0.5 }), c, 'p', range, 0);
    expect(s.at(0)).toBe(0);
    expect(s.at(5)).toBe(-10);
    expect(c.issues).toEqual([]);
  });

  it('holds driver samples and clamps overshoot to the range', () => {
    const c = { ...ctx(), drivers: { level: { times: [0, 1, 2], values: [-6, -12, -3] } } };
    const d = compileParam({ kind: 'driver', source: 'level', default: 0 }, c, 'p', range, 0);
    expect([d.at(-1), d.at(0.5), d.at(1.5), d.at(5)]).toEqual([0, -6, -12, -3]);
    const pan = compileParam(spring(-1, 1, { stiffness: 300, damping: 2 }), ctx(), 'p', { min: -1, max: 1 }, 0);
    for (let t = 0; t < 2; t += 0.01) expect(Math.abs(pan.at(t))).toBeLessThanOrEqual(1);
  });

  it('ramps a gain automation smoothly through a mix', () => {
    const graph = audioGraph({
      nodes: [
        clip({ id: 'tone', asset: 'tone', loop: true }),
        gain({ id: 'g', inputs: ['tone'], gain: tween(-40, 0, { start: 0.25, duration: 0.5, easing: 'linear' }) }),
      ],
      output: 'g',
      master: { limiter: false },
    });
    const ones = { sampleRate: SAMPLE_RATE, channels: [new Float32Array(4800).fill(0.5)] };
    const out = mix(graph, { duration: 1, assets: { tone: ones }, measure: false }).audio.channels[0] as Float32Array;
    expect(db((out[100] as number) / 0.5)).toBeCloseTo(-40, 3);
    expect(db((out[24_000] as number) / 0.5)).toBeCloseTo(-20, 1);
    expect(out[47_000]).toBeCloseTo(0.5, 6);
    let maxStep = 0;
    for (let i = 1; i < out.length; i++)
      maxStep = Math.max(maxStep, Math.abs((out[i] as number) - (out[i - 1] as number)));
    expect(maxStep).toBeLessThan(0.001);
  });
});

describe('mixing', () => {
  it('lines up branches with different latency (a limiter on one, none on the other)', () => {
    const tone = makeClip(5, 0.3, true);
    const graph: AudioGraph = {
      version: 1,
      nodes: {
        a: { id: 'a', kind: 'clip', asset: 'tone' },
        lim: { id: 'lim', kind: 'limiter', inputs: ['a'], ceiling: 0 },
        out: { id: 'out', kind: 'bus', inputs: ['lim', 'a'] },
      },
      output: 'out',
      master: { limiter: false },
    };
    const report = mix(graph, { duration: 0.5, assets: { tone }, measure: false });
    expect(report.latency).toBe(TruePeakLimiter.latency);
    const out = report.audio.channels[0] as Float32Array;
    const src = tone.channels[0] as Float32Array;
    // The tone peaks at 0.5, so the limiter passes it unchanged: the sum is twice the tone, in step.
    for (const i of [0, 1, 500, 9000, 14_000]) expect(out[i]).toBeCloseTo(2 * (src[i] as number), 5);
  });

  it('pans with constant power and 0 dB at the center, and fades with the chosen curve', () => {
    const ones = { sampleRate: SAMPLE_RATE, channels: [new Float32Array(48_000).fill(0.25)] };
    const graph = audioGraph({
      nodes: [
        clip({ id: 'c', asset: 'one' }),
        pan({ id: 'left', inputs: ['c'], pan: -1 }),
        fade({
          id: 'f',
          inputs: ['left'],
          in: { start: 0, duration: 0.5, curve: 'linear' },
          out: { start: 0.75, duration: 0.25 },
        }),
      ],
      output: 'f',
      master: { limiter: false },
    });
    const [l, r] = mix(graph, { duration: 1, assets: { one: ones }, measure: false }).audio.channels as [
      Float32Array,
      Float32Array,
    ];
    expect(l[12_000]).toBeCloseTo(0.25 * Math.SQRT2 * 0.5, 4);
    expect(r[12_000]).toBeCloseTo(0, 6);
    expect(l[30_000]).toBeCloseTo(0.25 * Math.SQRT2, 5);
    expect(l[47_990]).toBeLessThan(0.01);
  });

  it('plays clips with offsets, loops and fades, and voices with word timings', () => {
    const ramp = { sampleRate: SAMPLE_RATE, channels: [Float32Array.from({ length: 1000 }, (_, i) => i / 1000)] };
    const graph = audioGraph({
      nodes: [
        clip({ id: 'loop', asset: 'ramp', start: 0.01, offset: 500 / SAMPLE_RATE, loop: true, duration: 0.02 }),
        voice({ id: 'line', asset: 'ramp', start: 0.1, text: 'hi', words: [{ text: 'hi', start: 0, end: 0.02 }] }),
        bus({ id: 'out', inputs: ['loop', 'line'] }),
      ],
      output: 'out',
      master: { limiter: false },
    });
    const out = mix(graph, { duration: 0.2, assets: { ramp }, measure: false }).audio.channels[0] as Float32Array;
    expect(out[479]).toBe(0);
    expect(out[480]).toBeCloseTo(0.5, 6);
    expect(out[480 + 499]).toBeCloseTo(0.999, 6);
    expect(out[480 + 500]).toBeCloseTo(0.5, 6);
    expect(out[480 + 960]).toBe(0);
    expect(out[4800 + 10]).toBeCloseTo(0.01, 6);
  });

  it('mixes a composition over its duration with its anchors and seed, and reports silence for empty audio', () => {
    const ir = composition({
      id: 'beeps',
      width: 10,
      height: 10,
      fps: 30,
      duration: 1,
      seed: 3,
      anchors: { hit: { kind: 'marker', ref: 'hit', time: 0.5 } },
      audio: audioGraph({
        nodes: [synth({ id: 'pop', recipe: 'pop', start: at('hit') }), bus({ id: 'm', inputs: ['pop'] })],
        output: 'm',
      }),
      children: [],
    });
    const report = mixComposition(ir);
    const l = report.audio.channels[0] as Float32Array;
    expect(report.frames).toBe(48_000);
    expect(l.subarray(0, 24_000).every((v) => v === 0)).toBe(true);
    expect(l.subarray(24_000, 26_000).some((v) => v !== 0)).toBe(true);
    expect(sameBits(report.audio, mixComposition(ir).audio)).toBe(true);
    const silent = mixComposition({ ...ir, audio: {} });
    expect(silent.warnings).toEqual(['The composition has no audio graph.']);
    expect(silent.frames).toBe(48_000);
  });

  it('ducks music under a voice and reports the limiter', () => {
    const graph = audioGraph({
      nodes: [
        clip({ id: 'music', asset: 'music', loop: true }),
        clip({ id: 'line', asset: 'line', start: 0.5 }),
        duck({ id: 'ducked', inputs: ['music'], sidechain: 'line', amount: 12, attack: 0.02 }),
        bus({ id: 'mixbus', inputs: ['ducked', 'line'] }),
        limiter({ id: 'safety', inputs: ['mixbus'] }),
        eq({ id: 'tone', inputs: ['safety'], bands: [{ type: 'highpass', frequency: 30 }] }),
      ],
      output: 'tone',
    });
    const report = mix(graph, {
      duration: 1.5,
      assets: { music: makeClip(1, 0.5, true), line: makeClip(2, 0.6, false) },
    });
    expect(report.limiter?.ceiling).toBe(-1);
    expect(report.loudness?.truePeak).toBeLessThanOrEqual(-1);
    expect(report.latency).toBe(2 * TruePeakLimiter.latency);
  });
});
