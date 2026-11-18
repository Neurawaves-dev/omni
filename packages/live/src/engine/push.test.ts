/**
 * pushModel: an agent narrates through tool calls. Text pushed into a turn is
 * spoken with its cues; end() finishes the turn; an interruption drops what
 * was queued; recorded segments carry their words for captions.
 */
import { composition, ellipse, rect } from '@omni/core';
import { fakeProvider } from '@omni/speech/core';
import { describe, expect, it } from 'vitest';
import { liveScene } from '../scene/live-scene.ts';
import { fakeAudioSink } from '../testing.ts';
import { fakeTime } from '../time.ts';
import { omniEngine } from './omni-engine.ts';
import { pushModel } from './push.ts';
import type { CueEvent } from './types.ts';

function setup() {
  const time = fakeTime(5);
  const audio = fakeAudioSink(time, { lead: 0.03 });
  const scene = liveScene({
    base: composition({
      id: 'board',
      width: 1280,
      height: 720,
      fps: 30,
      duration: 1,
      children: [
        rect({ id: 'bg', x: 640, y: 360, width: 1280, height: 720, fill: '#0b1026' }),
        ellipse({ id: 'dot', x: 400, y: 360, width: 40, height: 40, fill: '#f59e0b', opacity: 0 }),
      ],
    }),
  });
  const model = pushModel();
  const engine = omniEngine({
    model: { provider: model.provider, model: 'agent' },
    speech: fakeProvider({ audio: 'silent', sampleRate: 16_000 }),
    audio,
    scene,
    timers: time.timers,
  });
  const cues: CueEvent[] = [];
  engine.on('cue', (c) => cues.push(c));
  return { time, engine, model, cues, scene };
}

describe('pushModel', () => {
  it('speaks pushed text with its cues and finishes the turn on end()', async () => {
    const { time, engine, model, cues } = setup();
    await engine.start();
    const done = engine.sendText('(narration)');
    model.push('Here is {show dot}a dot. ');
    await time.advance(0.5);
    model.push('It {pulse dot}pulses now.');
    model.end();
    await time.advance(10);
    const metrics = await done;
    expect(cues.map((c) => [c.verb, c.status])).toEqual([
      ['show', 'fired'],
      ['pulse', 'fired'],
    ]);
    expect(metrics.sentences).toBe(2);
    const words = engine.recording().segments.flatMap((s) => s.words ?? []);
    expect(words.map((w) => w.text)).toEqual(['Here', 'is', 'a', 'dot.', 'It', 'pulses', 'now.']);
    for (let i = 1; i < words.length; i++) {
      expect(words[i]?.start ?? 0).toBeGreaterThanOrEqual(words[i - 1]?.start ?? 0);
    }
  });

  it('an interruption ends the stream; the next push opens a new turn', async () => {
    const { time, engine, model } = setup();
    await engine.start();
    const first = engine.sendText('(narration)');
    model.push('One sentence here. Two sentences here. Three sentences here. ');
    await time.advance(0.6);
    engine.interrupt();
    await first;
    expect(model.backlog).toBe(0);
    const second = engine.sendText('(answer)');
    model.push('A fresh answer.');
    model.end();
    await time.advance(10);
    expect((await second).sentences).toBe(1);
  });
});
