/** fast-check generators for audio graphs and signals. */
import { rng } from '@omni/core';
import fc from 'fast-check';
import type { AudioData } from '../src/buffer.ts';
import { SAMPLE_RATE } from '../src/constants.ts';
import type { AudioGraph, AudioNode, MasterSpec, Param, SynthRecipe } from '../src/graph/types.ts';
import { PRESET_NAMES } from '../src/synth/presets.ts';

/** A short seeded clip: a sine or noise, mono or stereo. */
export function makeClip(seed: number, seconds: number, stereo: boolean): AudioData {
  const n = Math.max(64, Math.round(seconds * SAMPLE_RATE));
  const r = rng(seed, 'test/clip', 'samples');
  const f = 80 + r.next() * 4000;
  const noisy = r.chance(0.5);
  const make = (c: number): Float32Array => {
    const x = new Float32Array(n);
    const s = rng(seed, 'test/clip', `ch${c}`);
    for (let i = 0; i < n; i++) x[i] = 0.5 * (noisy ? s.next() * 2 - 1 : Math.sin((2 * Math.PI * f * i) / SAMPLE_RATE));
    return x;
  };
  return { sampleRate: SAMPLE_RATE, channels: stereo ? [make(0), make(1)] : [make(0)] };
}

const time = (duration: number) => fc.double({ min: 0, max: duration, noNaN: true });

const arbAutomation = (duration: number, min: number, max: number): fc.Arbitrary<Param> =>
  fc.oneof(
    fc.double({ min, max, noNaN: true }),
    fc
      .array(fc.tuple(time(duration), fc.double({ min, max, noNaN: true })), { minLength: 1, maxLength: 4 })
      .map((frames): Param => ({ kind: 'keyframes', frames: frames.map(([at, value]) => ({ at, value })) })),
    fc
      .record({
        from: fc.double({ min, max, noNaN: true }),
        to: fc.double({ min, max, noNaN: true }),
        start: time(duration),
      })
      .map((t): Param => ({ kind: 'tween', ...t, duration: duration / 2, easing: 'sine-in-out' })),
    fc
      .record({
        from: fc.double({ min, max, noNaN: true }),
        to: fc.double({ min, max, noNaN: true }),
        start: time(duration),
      })
      .map((s): Param => ({ kind: 'spring', ...s, stiffness: 120, damping: 8, mass: 1 })),
  );

const arbRecipe: fc.Arbitrary<SynthRecipe> = fc
  .record({
    source: fc.oneof(
      fc.record({
        type: fc.constant('osc' as const),
        wave: fc.constantFrom('sine', 'triangle', 'saw', 'square', 'pulse'),
        freq: fc.double({ min: 40, max: 8000, noNaN: true }),
      }),
      fc.record({ type: fc.constant('noise' as const), color: fc.constantFrom('white', 'pink', 'brown') }),
      fc.record({
        type: fc.constant('fm' as const),
        freq: fc.double({ min: 40, max: 4000, noNaN: true }),
        ratio: fc.double({ min: 0.5, max: 5, noNaN: true }),
        index: fc.double({ min: 0, max: 4, noNaN: true }),
      }),
    ),
    cutoff: fc.option(fc.double({ min: 100, max: 12_000, noNaN: true }), { nil: undefined }),
    duration: fc.double({ min: 0.01, max: 0.4, noNaN: true }),
    attack: fc.double({ min: 0, max: 0.05, noNaN: true }),
    sustain: fc.double({ min: 0, max: 1, noNaN: true }),
  })
  .map((r) => ({
    duration: r.duration,
    layers: [
      {
        source: r.source,
        ...(r.cutoff === undefined ? {} : { filter: { type: 'lowpass' as const, cutoff: r.cutoff } }),
        env: { attack: r.attack, decay: 0.1, sustain: r.sustain, release: 0.05 },
      },
    ],
  }));

export type GraphCase = { graph: AudioGraph; assets: Record<string, AudioData>; duration: number; seed: number };

type SourceSpec =
  | { kind: 'preset'; preset: string; start: number; gain: Param; pan: Param }
  | { kind: 'recipe'; recipe: SynthRecipe; notes: { at: number; note: number; velocity: number }[] }
  | {
      kind: 'clip';
      seed: number;
      length: number;
      stereo: boolean;
      start: number;
      offset: number;
      loop: boolean;
      fade: number;
      voice: boolean;
    };

type ProcessorSpec =
  | { kind: 'bus' | 'gain'; gain: Param }
  | { kind: 'pan'; pan: Param }
  | { kind: 'eq'; type: string; frequency: Param; gain: number }
  | { kind: 'compressor'; threshold: number; ratio: number; side: boolean }
  | { kind: 'limiter'; ceiling: number }
  | { kind: 'reverb'; decay: number; mix: number }
  | { kind: 'delay'; time: Param; feedback: number; pingPong: boolean }
  | { kind: 'duck'; amount: number; threshold: number }
  | { kind: 'fade'; start: number; length: number; out: boolean };

/** Random audio graphs: 1 to 4 sources, 0 to 4 processors wired into a DAG, summed into the output bus. */
export function arbGraph(options: { maxDuration?: number } = {}): fc.Arbitrary<GraphCase> {
  const maxDuration = options.maxDuration ?? 0.5;
  return fc
    .record({
      duration: fc.double({ min: 0.05, max: maxDuration, noNaN: true }),
      seed: fc.integer({ min: 0, max: 0xffffffff }),
    })
    .chain(({ duration, seed }) => {
      const source: fc.Arbitrary<SourceSpec> = fc.oneof(
        fc.record({
          kind: fc.constant('preset' as const),
          preset: fc.constantFrom(...PRESET_NAMES),
          start: time(duration),
          gain: arbAutomation(duration, -30, 0),
          pan: arbAutomation(duration, -1, 1),
        }),
        fc.record({
          kind: fc.constant('recipe' as const),
          recipe: arbRecipe,
          notes: fc.array(
            fc.record({
              at: time(duration),
              note: fc.integer({ min: 30, max: 96 }),
              velocity: fc.double({ min: 0, max: 1, noNaN: true }),
            }),
            { minLength: 1, maxLength: 5 },
          ),
        }),
        fc.record({
          kind: fc.constant('clip' as const),
          seed: fc.integer({ min: 0, max: 1000 }),
          length: fc.double({ min: 0.01, max: 0.6, noNaN: true }),
          stereo: fc.boolean(),
          start: time(duration),
          offset: fc.double({ min: 0, max: 0.05, noNaN: true }),
          loop: fc.boolean(),
          fade: fc.double({ min: 0, max: 0.05, noNaN: true }),
          voice: fc.boolean(),
        }),
      );
      const processor: fc.Arbitrary<ProcessorSpec> = fc.oneof(
        fc.record({ kind: fc.constantFrom('bus' as const, 'gain' as const), gain: arbAutomation(duration, -24, 6) }),
        fc.record({ kind: fc.constant('pan' as const), pan: arbAutomation(duration, -1, 1) }),
        fc.record({
          kind: fc.constant('eq' as const),
          type: fc.constantFrom('lowpass', 'highpass', 'bandpass', 'notch', 'peaking', 'lowshelf', 'highshelf'),
          frequency: arbAutomation(duration, 60, 12_000),
          gain: fc.double({ min: -12, max: 12, noNaN: true }),
        }),
        fc.record({
          kind: fc.constant('compressor' as const),
          threshold: fc.double({ min: -40, max: 0, noNaN: true }),
          ratio: fc.double({ min: 1, max: 20, noNaN: true }),
          side: fc.boolean(),
        }),
        fc.record({ kind: fc.constant('limiter' as const), ceiling: fc.double({ min: -6, max: 0, noNaN: true }) }),
        fc.record({
          kind: fc.constant('reverb' as const),
          decay: fc.double({ min: 0.05, max: 0.3, noNaN: true }),
          mix: fc.double({ min: 0, max: 1, noNaN: true }),
        }),
        fc.record({
          kind: fc.constant('delay' as const),
          time: arbAutomation(duration, 0.005, 0.2),
          feedback: fc.double({ min: 0, max: 0.9, noNaN: true }),
          pingPong: fc.boolean(),
        }),
        fc.record({
          kind: fc.constant('duck' as const),
          amount: fc.double({ min: 0, max: 24, noNaN: true }),
          threshold: fc.double({ min: -60, max: -10, noNaN: true }),
        }),
        fc.record({
          kind: fc.constant('fade' as const),
          start: time(duration),
          length: fc.double({ min: 0, max: duration, noNaN: true }),
          out: fc.boolean(),
        }),
      );
      return fc.record({
        sources: fc.array(source, { minLength: 1, maxLength: 4 }),
        processors: fc.array(fc.tuple(processor, fc.nat(), fc.nat(), fc.nat()), { maxLength: 4 }),
        master: fc.oneof(
          fc.constant<MasterSpec | undefined>(undefined),
          fc.record({ normalize: fc.record({ target: fc.double({ min: -24, max: -12, noNaN: true }) }) }),
          fc.constant<MasterSpec>({ limiter: false }),
          fc.record({
            gain: fc.double({ min: -12, max: 6, noNaN: true }),
            limiter: fc.record({ ceiling: fc.double({ min: -3, max: 0, noNaN: true }) }),
          }),
        ),
        duration: fc.constant(duration),
        seed: fc.constant(seed),
      });
    })
    .map(({ sources, processors, master, duration, seed }) => {
      const nodes: AudioNode[] = [];
      const assets: Record<string, AudioData> = {};
      sources.forEach((s, i) => {
        const id = `s${i}`;
        if (s.kind === 'preset') {
          nodes.push({ id, kind: 'synth', recipe: s.preset, start: s.start, gain: s.gain, pan: s.pan });
        } else if (s.kind === 'recipe') {
          nodes.push({ id, kind: 'synth', recipe: s.recipe, notes: s.notes });
        } else {
          assets[`a${i}`] = makeClip(s.seed, s.length, s.stereo);
          const base = { id, asset: `a${i}`, start: s.start, offset: s.offset, fadeIn: s.fade, fadeOut: s.fade };
          nodes.push(
            s.voice
              ? { ...base, kind: 'voice', words: [{ text: 'word', start: 0, end: s.length / 2 }] }
              : { ...base, kind: 'clip', loop: s.loop, ...(s.loop ? { duration: duration } : {}) },
          );
        }
      });
      const consumed = new Set<string>();
      processors.forEach(([p, a, b, c], i) => {
        const id = `p${i}`;
        const pool = nodes.map((n) => n.id);
        const first = pool[a % pool.length] as string;
        const second = pool[b % pool.length] as string;
        const inputs = first === second ? [first] : [first, second];
        for (const input of inputs) consumed.add(input);
        const side = pool[c % pool.length] as string;
        switch (p.kind) {
          case 'bus':
          case 'gain':
            nodes.push({ id, kind: p.kind, inputs, gain: p.gain });
            break;
          case 'pan':
            nodes.push({ id, kind: 'pan', inputs, pan: p.pan });
            break;
          case 'eq':
            nodes.push({
              id,
              kind: 'eq',
              inputs,
              bands: [{ type: p.type as 'peaking', frequency: p.frequency, gain: p.gain }],
            });
            break;
          case 'compressor':
            nodes.push({
              id,
              kind: 'compressor',
              inputs,
              threshold: p.threshold,
              ratio: p.ratio,
              ...(p.side ? { sidechain: side } : {}),
            });
            if (p.side) consumed.add(side);
            break;
          case 'limiter':
            nodes.push({ id, kind: 'limiter', inputs, ceiling: p.ceiling });
            break;
          case 'reverb':
            nodes.push({ id, kind: 'reverb', inputs, decay: p.decay, mix: p.mix });
            break;
          case 'delay':
            nodes.push({ id, kind: 'delay', inputs, time: p.time, feedback: p.feedback, pingPong: p.pingPong });
            break;
          case 'duck':
            nodes.push({ id, kind: 'duck', inputs, sidechain: side, amount: p.amount, threshold: p.threshold });
            consumed.add(side);
            break;
          case 'fade':
            nodes.push({ id, kind: 'fade', inputs, [p.out ? 'out' : 'in']: { start: p.start, duration: p.length } });
            break;
        }
      });
      const sinks = nodes.map((n) => n.id).filter((id) => !consumed.has(id));
      nodes.push({
        id: 'out',
        kind: 'bus',
        inputs: sinks.length > 0 ? sinks : [nodes[nodes.length - 1]?.id as string],
      });
      const graph: AudioGraph = {
        version: 1,
        nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
        output: 'out',
        ...(master === undefined ? {} : { master }),
      };
      return { graph, assets, duration, seed };
    });
}
