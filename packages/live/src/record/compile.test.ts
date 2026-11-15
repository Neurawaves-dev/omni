import { mixComposition } from '@omni/audio';
import { composition, ellipse, evaluate, parse, serialize } from '@omni/core';
import { fakeLlm } from '@omni/llm';
import { fakeProvider } from '@omni/speech/core';
import { describe, expect, it } from 'vitest';
import { omniEngine } from '../engine/omni-engine.ts';
import { liveScene } from '../scene/live-scene.ts';
import { fakeAudioSink } from '../testing.ts';
import { fakeTime } from '../time.ts';
import { compileRecording } from './compile.ts';

describe('recording', () => {
  it('compiles a session with a barge-in to a composition with its voice track, cut where it was heard', async () => {
    const time = fakeTime(5);
    const audio = fakeAudioSink(time);
    const scene = liveScene({
      base: composition({
        id: 'board',
        width: 640,
        height: 360,
        fps: 30,
        duration: 1,
        children: [ellipse({ id: 'dot', x: 100, y: 100, width: 30, height: 30, fill: '#f59e0b', opacity: 0 })],
      }),
    });
    scene.apply({ op: 'bind', at: 0, id: 'dot', prop: 'x', source: 'x', default: 100, smoothing: 0.1 });
    const engine = omniEngine({
      model: {
        provider: fakeLlm({
          script: ['A {show dot}dot appears. {circle c 320 180 60}Then a circle. And more words follow here.'],
        }),
        model: 'fake',
      },
      speech: fakeProvider({ sampleRate: 16_000 }),
      audio,
      scene,
      timers: time.timers,
    });
    await engine.start();
    const turn = engine.sendText('Go');
    for (
      let i = 0;
      i < 600 && !(audio.plays.length >= 3 && time.now() > (audio.plays[2]?.start as number) + 0.3);
      i++
    ) {
      await time.advance(0.01);
      if (i % 25 === 0) scene.feed('x', 100 + (time.now() - 5) * 50, time.now() - 5);
    }
    const info = engine.interrupt();
    await turn;
    await time.advance(0.5);
    const rec = engine.recording();
    const { composition: ir, voice, duration } = compileRecording(rec);
    // It is plain IR: it serializes, parses back and evaluates without drivers.
    const back = parse(serialize(ir));
    expect(back.durationFrames).toBe(Math.ceil(duration * 30));
    expect(back.assets.voice).toMatchObject({ kind: 'audio', src: 'voice.wav' });
    const dotAt = (t: number) =>
      (evaluate(back, t).ops.find((o) => o.op === 'ellipse' && o.id === 'dot') ?? { opacity: 0, matrix: [] }) as {
        opacity: number;
        matrix: number[];
      };
    const cue = rec.scene.log.find((e) => e.mutation.op === 'animate' && e.mutation.id === 'dot')?.at as number;
    expect(dotAt(cue - 0.05).opacity).toBe(0);
    expect(dotAt(cue + 0.5).opacity).toBe(1);
    // The bound x was recorded as keyframes of what was shown.
    const t = cue + 0.6;
    const live = evaluate(scene.ir, t, { drivers: scene.drivers }).ops.find(
      (o) => o.op === 'ellipse' && o.id === 'dot',
    );
    expect(dotAt(t).matrix[4]).toBeCloseTo((live as { matrix: number[] } | undefined)?.matrix[4] as number, 6);
    expect(dotAt(t).matrix[4]).toBeGreaterThan(100);
    // The voice is heard until the barge-in, fades over 80 ms, then is silent.
    const samples = voice?.channels[0] as Float32Array;
    const rate = voice?.sampleRate as number;
    const cut = Math.round((info?.at as number) * rate);
    const energy = (a: number, b: number) => samples.subarray(a, b).reduce((s, v) => s + v * v, 0);
    expect(energy(cut - rate * 0.2, cut)).toBeGreaterThan(0);
    expect(energy(cut + Math.round(0.081 * rate), samples.length)).toBe(0);
    // The offline mixer plays it from the composition's audio graph.
    const mix = mixComposition(back, { assets: { voice: voice as never } });
    expect(mix.frames).toBe(Math.round((back.durationFrames / 30) * 48_000));
    expect(mix.audio.channels[0]?.some((v) => v !== 0)).toBe(true);
  });

  it('refuses an empty recording', () => {
    const scene = liveScene({
      base: composition({ id: 'x', width: 64, height: 64, fps: 30, duration: 1, children: [] }),
    });
    const compiled = compileRecording({ scene, segments: [], duration: 0 }, { tail: 0.5 });
    expect(compiled.voice).toBeNull();
    expect(compiled.composition.durationFrames).toBe(45);
  });
});
