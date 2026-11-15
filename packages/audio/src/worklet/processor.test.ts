/**
 * The AudioWorklet processor, driven the way a browser drives it: a fake
 * AudioWorkletGlobalScope, then one process() call per 128-frame render
 * quantum. Its output must equal the offline mix bit for bit. The real
 * browser run is examples/browser/parity.ts (T5).
 */
import { composition, rect } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { makeClip } from '../../test/arbitraries.ts';
import { sameBits } from '../../test/helpers.ts';
import { synthTrackGraph } from '../../test/signals.ts';
import type { AudioData } from '../buffer.ts';
import { BLOCK } from '../constants.ts';
import { audioGraph, bus, clip, duck, feedbackDelay, limiter, synth } from '../graph/builders.ts';
import { mixComposition } from '../mix/mix.ts';
import { createMixProcessorClass, PROCESSOR_NAME, type ProcessorClass, workletOptions } from './processor.ts';

class FakePort {
  readonly sent: unknown[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  postMessage(message: unknown): void {
    this.sent.push(message);
  }
}

class FakeAudioWorkletProcessor {
  readonly port = new FakePort();
}

/** Run a processor for `quanta` render quanta, as AudioWorkletGlobalScope would, and collect its output. */
function runWorklet(
  Processor: ProcessorClass,
  processorOptions: unknown,
  quanta: number,
): AudioData & { node: InstanceType<ProcessorClass> } {
  const node = new Processor({ processorOptions });
  const l = new Float32Array(quanta * BLOCK);
  const r = new Float32Array(quanta * BLOCK);
  const outL = new Float32Array(BLOCK);
  const outR = new Float32Array(BLOCK);
  for (let q = 0; q < quanta; q++) {
    // Browsers hand the processor zeroed buffers each quantum.
    outL.fill(0);
    outR.fill(0);
    expect(node.process([], [[outL, outR]], {})).toBe(true);
    l.set(outL, q * BLOCK);
    r.set(outR, q * BLOCK);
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
  it('registers as "omni-mix" from the worklet module inside an AudioWorkletGlobalScope', async () => {
    const g = globalThis as Record<string, unknown>;
    const registered: Record<string, unknown> = {};
    g.AudioWorkletProcessor = FakeAudioWorkletProcessor;
    g.registerProcessor = (name: string, cls: unknown) => {
      registered[name] = cls;
    };
    g.sampleRate = 48_000;
    try {
      await import('./register.ts');
      expect(typeof registered[PROCESSOR_NAME]).toBe('function');
    } finally {
      delete g.AudioWorkletProcessor;
      delete g.registerProcessor;
      delete g.sampleRate;
    }
  });

  it('renders 128-frame quanta that match the offline mix bit for bit', () => {
    const seconds = 3;
    const ir = scene(seconds);
    const assets = { line: makeClip(4, 1.5, false) };
    const offline = mixComposition(ir, { assets, measure: false });
    expect(offline.normalization?.reached).toBe(true);
    const Processor = createMixProcessorClass(FakeAudioWorkletProcessor, 48_000);
    const quanta = Math.ceil(offline.frames / BLOCK);
    const live = runWorklet(Processor, workletOptions(ir, assets, offline), quanta);
    const trimmed = { sampleRate: 48_000, channels: live.channels.map((c) => c.subarray(0, offline.frames)) };
    expect(trimmed.channels[0]?.some((v) => v !== 0)).toBe(true);
    expect(sameBits(trimmed, offline.audio)).toBe(true);
  });

  it('is silent after the end, says so once, and seeks exactly', () => {
    const seconds = 1;
    const ir = scene(seconds);
    const assets = { line: makeClip(4, 0.5, false) };
    const offline = mixComposition(ir, { assets, measure: false });
    const Processor = createMixProcessorClass(FakeAudioWorkletProcessor, 48_000);
    const options = workletOptions(ir, assets, offline);
    const quanta = Math.ceil(offline.frames / BLOCK) + 3;
    const run = runWorklet(Processor, options, quanta);
    const tail = run.channels[0]?.subarray(offline.frames) ?? new Float32Array();
    expect(tail.every((v) => v === 0)).toBe(true);
    const port = run.node.port as unknown as FakePort;
    expect(port.sent).toEqual([{ type: 'ended', frame: Math.ceil(offline.frames / BLOCK) * BLOCK }]);

    // Seek to block 100: the next quantum equals the offline mix from frame 12800.
    port.onmessage?.({ data: { type: 'seek', frame: 100 * BLOCK + 5 } });
    const l = new Float32Array(BLOCK);
    const r = new Float32Array(BLOCK);
    run.node.process([], [[l, r]], {});
    expect(
      sameBits(
        { sampleRate: 48_000, channels: [l, r] },
        {
          sampleRate: 48_000,
          channels: offline.audio.channels.map((c) => c.slice(100 * BLOCK, 101 * BLOCK)),
        },
      ),
    ).toBe(true);
  });

  it('refuses an AudioContext that is not at 48 kHz', () => {
    const ir = scene(1);
    const Processor = createMixProcessorClass(FakeAudioWorkletProcessor, 44_100);
    expect(
      () =>
        new Processor({ processorOptions: workletOptions(ir, { line: makeClip(1, 0.1, false) }, { masterGainDb: 0 }) }),
    ).toThrowError(expect.objectContaining({ code: 'OMNI_AUDIO_SAMPLE_RATE' }));
  });
});
