/**
 * The AudioWorklet processor, driven the way a browser drives it: the
 * worklet module bundled into one script and run in a deny-by-default
 * AudioWorkletGlobalScope (test/worklet-scope.ts: ECMAScript built-ins plus
 * what Web Audio API 1.1 §1.32.3 and §1.32.5 define, nothing else), then one
 * process() call per 128-frame render quantum. Its output must equal the
 * offline mix bit for bit. The real browser run is examples/browser/parity.ts
 * (T5).
 */
import { composition, rect } from '@omni/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { makeClip } from '../../test/arbitraries.ts';
import { sameBits } from '../../test/helpers.ts';
import { synthTrackGraph } from '../../test/signals.ts';
import {
  bundleWorklet,
  ECMASCRIPT_GLOBALS,
  type Processor,
  WORKLET_GLOBALS,
  type WorkletScope,
  workletScope,
} from '../../test/worklet-scope.ts';
import type { AudioData } from '../buffer.ts';
import { BLOCK } from '../constants.ts';
import { audioGraph, bus, clip, duck, feedbackDelay, limiter, synth } from '../graph/builders.ts';
import { mixComposition } from '../mix/mix.ts';
import { PROCESSOR_NAME, workletOptions } from './processor.ts';

let bundle = '';
beforeAll(async () => {
  bundle = await bundleWorklet();
}, 60_000);

/** A fresh scope at `sampleRate` with the worklet module loaded, as `audioWorklet.addModule()` does. */
function loadedScope(sampleRate = 48_000): WorkletScope {
  const scope = workletScope(sampleRate);
  scope.evaluate(bundle, 'omni-worklet.js');
  return scope;
}

/** Run a processor for `quanta` render quanta, as the audio thread would, and collect its output. */
function runWorklet(scope: WorkletScope, processorOptions: unknown, quanta: number): AudioData & { node: Processor } {
  const node = scope.construct(PROCESSOR_NAME, processorOptions);
  const l = new Float32Array(quanta * BLOCK);
  const r = new Float32Array(quanta * BLOCK);
  for (let q = 0; q < quanta; q++) {
    // Browsers hand the processor zeroed buffers each quantum.
    const out = scope.render(node, q * BLOCK, BLOCK);
    expect(out.result).toBe(true);
    l.set(out.l, q * BLOCK);
    r.set(out.r, q * BLOCK);
  }
  return { sampleRate: 48_000, channels: [l, r], node };
}

function scene(seconds: number) {
  const music = synthTrackGraph(seconds);
  const graph = audioGraph({
    nodes: [
      ...Object.values(music.nodes).filter((n) => n.id !== 'master'),
      clip({ id: 'line', asset: 'line', start: 0.5, fadeIn: 0.01, fadeOut: 0.05 }),
      synth({ id: 'typing', recipe: 'typing', start: 1.2 }),
      feedbackDelay({ id: 'echo', inputs: ['typing'], time: 0.18, feedback: 0.4, pingPong: true }),
      duck({ id: 'ducked', inputs: ['glue'], sidechain: 'line', amount: 9 }),
      limiter({ id: 'voice-limit', inputs: ['line'], ceiling: -3 }),
      bus({ id: 'master', inputs: ['ducked', 'voice-limit', 'echo'] }),
    ],
    output: 'master',
    master: { normalize: { target: -16 } },
  });
  return composition({
    id: 'worklet-scene',
    width: 64,
    height: 36,
    fps: 30,
    duration: seconds,
    seed: 11,
    audio: graph,
    assets: { line: { kind: 'audio', src: 'line.wav' } },
    children: [rect({ id: 'box', width: 10, height: 10, fill: '#fff' })],
  });
}

describe('AudioWorklet processor', () => {
  it('runs in a scope with only the ECMAScript built-ins and the AudioWorkletGlobalScope members', () => {
    const scope = loadedScope();
    const allowed = new Set([...ECMASCRIPT_GLOBALS, ...WORKLET_GLOBALS]);
    expect(scope.globals.filter((name) => !allowed.has(name))).toEqual([]);
    // What T5 found missing in a real worklet, and other globals Node or a window would have.
    for (const name of [
      'TextEncoder',
      'TextDecoder',
      'fetch',
      'setTimeout',
      'setInterval',
      'queueMicrotask',
      'performance',
      'crypto',
      'console',
      'structuredClone',
      'URL',
      'atob',
      'process',
      'Buffer',
      'require',
      'window',
      'self',
      'WebAssembly',
    ]) {
      expect(scope.typeOf(name), name).toBe('undefined');
    }
    for (const name of WORKLET_GLOBALS) expect(scope.typeOf(name), name).not.toBe('undefined');
  });

  it('registers as "omni-mix" when the bundled module loads in the scope', () => {
    const scope = loadedScope();
    expect(Object.keys(scope.registered)).toEqual([PROCESSOR_NAME]);
    expect(typeof scope.registered[PROCESSOR_NAME]).toBe('function');
  });

  it('renders 128-frame quanta that match the offline mix bit for bit', () => {
    const seconds = 3;
    const ir = scene(seconds);
    const assets = { line: makeClip(4, 1.5, false) };
    const offline = mixComposition(ir, { assets, measure: false });
    expect(offline.normalization?.reached).toBe(true);
    const quanta = Math.ceil(offline.frames / BLOCK);
    const live = runWorklet(loadedScope(), workletOptions(ir, assets, offline), quanta);
    const trimmed = { sampleRate: 48_000, channels: live.channels.map((c) => c.subarray(0, offline.frames)) };
    expect(trimmed.channels[0]?.some((v) => v !== 0)).toBe(true);
    expect(sameBits(trimmed, offline.audio)).toBe(true);
  });

  it('is silent after the end, says so once, and seeks exactly', () => {
    const seconds = 1;
    const ir = scene(seconds);
    const assets = { line: makeClip(4, 0.5, false) };
    const offline = mixComposition(ir, { assets, measure: false });
    const scope = loadedScope();
    const options = workletOptions(ir, assets, offline);
    const quanta = Math.ceil(offline.frames / BLOCK) + 3;
    const run = runWorklet(scope, options, quanta);
    const tail = run.channels[0]?.subarray(offline.frames) ?? new Float32Array();
    expect(tail.every((v) => v === 0)).toBe(true);
    const port = run.node.port;
    expect(port.sent).toEqual([{ type: 'ended', frame: Math.ceil(offline.frames / BLOCK) * BLOCK }]);

    // Seek to block 100: the next quantum equals the offline mix from frame 12800.
    port.onmessage?.({ data: { type: 'seek', frame: 100 * BLOCK + 5 } });
    const next = scope.render(run.node, quanta * BLOCK, BLOCK);
    expect(
      sameBits(
        { sampleRate: 48_000, channels: [next.l, next.r] },
        {
          sampleRate: 48_000,
          channels: offline.audio.channels.map((c) => c.slice(100 * BLOCK, 101 * BLOCK)),
        },
      ),
    ).toBe(true);
  });

  it('refuses an AudioContext that is not at 48 kHz', () => {
    const ir = scene(1);
    const scope = loadedScope(44_100);
    let error: unknown;
    try {
      scope.construct(PROCESSOR_NAME, workletOptions(ir, { line: makeClip(1, 0.1, false) }, { masterGainDb: 0 }));
    } catch (e) {
      error = e;
    }
    expect((error as { code?: unknown } | undefined)?.code).toBe('OMNI_AUDIO_SAMPLE_RATE');
  });
});
