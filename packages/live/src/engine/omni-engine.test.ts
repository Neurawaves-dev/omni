/**
 * The Omni engine on a fake model, fake speech and a fake clock: look-ahead,
 * cues firing on their words, a late asset holding the narration at a
 * sentence boundary, and barge-in cancelling queued speech and cues.
 */
import { composition, ellipse, rect } from '@omni/core';
import { fakeLlm } from '@omni/llm';
import { fakePlan, fakeProvider, type SpeechProvider } from '@omni/speech/core';
import { describe, expect, it } from 'vitest';
import { liveScene } from '../scene/live-scene.ts';
import { parseUnits } from '../stream/cue-stream.ts';
import { fakeAudioSink, scriptedVad } from '../testing.ts';
import { type FakeTime, fakeTime } from '../time.ts';
import type { VadSource } from '../vad/types.ts';
import { omniEngine } from './omni-engine.ts';
import type { CueEvent, LiveState } from './types.ts';

const scene = () =>
  liveScene({
    base: composition({
      id: 'lesson',
      width: 1280,
      height: 720,
      fps: 30,
      duration: 1,
      children: [
        rect({ id: 'bg', x: 640, y: 360, width: 1280, height: 720, fill: '#0b1026' }),
        ellipse({ id: 'dot', x: 400, y: 360, width: 40, height: 40, fill: '#f59e0b', opacity: 0 }),
        rect({ id: 'tri', x: 800, y: 360, width: 200, height: 200, fill: '#38bdf8', opacity: 0 }),
      ],
    }),
  });

/** A provider whose synthesis takes `seconds` on the fake clock, logging when each request was made. */
function slowSpeech(time: FakeTime, seconds: number) {
  const inner = fakeProvider({ audio: 'silent', sampleRate: 16_000 });
  const requests: { text: string; at: number }[] = [];
  const provider: SpeechProvider = {
    ...inner,
    async synthesize(request) {
      requests.push({ text: request.text, at: time.now() });
      await new Promise<void>((resolve) => time.timers.setTimeout(resolve, seconds * 1000));
      request.signal?.throwIfAborted();
      return inner.synthesize(request);
    },
  };
  return { provider, requests };
}

function setup(
  reply: string | string[],
  options: { speechDelay?: number; loadAsset?: (id: string) => number; vad?: VadSource; heard?: string } = {},
) {
  const time = fakeTime(10);
  const audio = fakeAudioSink(time, { lead: 0.03 });
  const speech = slowSpeech(time, options.speechDelay ?? 0.05);
  if (options.heard !== undefined) {
    const heard = options.heard;
    speech.provider.transcribe = async (request) => {
      speech.requests.push({ text: `transcribe ${request.mime} ${request.audio.length}`, at: time.now() });
      return { text: heard, words: [] };
    };
  }
  const model = fakeLlm({ script: (Array.isArray(reply) ? reply : [reply]).map((r) => ({ text: r })), chunkSize: 7 });
  const s = scene();
  const loadAsset =
    options.loadAsset === undefined
      ? undefined
      : (_asset: unknown, id: string) =>
          new Promise<void>((resolve) => time.timers.setTimeout(resolve, (options.loadAsset?.(id) ?? 0) * 1000));
  const engine = omniEngine({
    model: { provider: model, model: 'fake' },
    speech: speech.provider,
    audio,
    scene: s,
    timers: time.timers,
    ...(loadAsset === undefined ? {} : { loadAsset }),
    ...(options.vad === undefined ? {} : { vad: options.vad }),
  });
  const cues: CueEvent[] = [];
  const states: LiveState[] = [];
  engine.on('cue', (c) => cues.push(c));
  engine.on('state', (e) => states.push(e.state));
  return { time, audio, speech, model, scene: s, engine, cues, states };
}

/** Run until the promise settles, in steps of the fake clock. */
async function runUntil<T>(time: FakeTime, promise: Promise<T>, limit = 60): Promise<T> {
  let done = false;
  let value: T | undefined;
  promise.then((v) => {
    done = true;
    value = v;
  });
  for (let t = 0; t < limit && !done; t += 0.05) await time.advance(0.05);
  if (!done) throw new Error('the turn did not finish');
  return value as T;
}

const FIVE =
  'One {show dot}dot sits here. Two dots make a line. Three make a {show tri}triangle. ' +
  'Four make a square. Five make a pentagon.';

describe('omni engine', () => {
  it('requests speech two sentences ahead of the one playing, and no further', async () => {
    const { time, audio, speech, engine } = setup(FIVE, { speechDelay: 0.4 });
    await engine.start();
    const metrics = await runUntil(time, engine.sendText('Shapes?'));
    const starts = audio.plays.map((p) => p.start);
    expect(starts).toHaveLength(5);
    const asked = speech.requests.map((r) => r.at);
    expect(speech.requests.map((r) => r.text)).toEqual(parseUnits(FIVE).map((u) => u.speech));
    for (let k = 0; k < 5; k++) {
      // While sentence k plays, k+1 and k+2 were already requested ...
      for (const ahead of [k + 1, k + 2]) if (ahead < 5) expect(asked[ahead]).toBeLessThanOrEqual(starts[k] as number);
      // ... and k+3 waits until k+1 starts.
      if (k + 3 < 5) expect(asked[k + 3]).toBeGreaterThanOrEqual((starts[k + 1] as number) - 1e-9);
    }
    // Back to back: each sentence starts where the last ended.
    for (let k = 1; k < 5; k++) expect(starts[k]).toBeCloseTo(audio.plays[k - 1]?.end as number, 9);
    expect(metrics).toMatchObject({ sentences: 5, speechRequests: 5, maxLookahead: 2, underruns: 0, holds: 0 });
    // First audio: the model answers at once, the first speech takes 0.4 s, then the sink's 30 ms lead.
    expect(metrics.firstAudio).toBeCloseTo(0.43, 2);
  });

  it('fires each cue on its word, on the audio clock, and the scene shows it from that time', async () => {
    const { time, audio, engine, cues, scene: s } = setup(FIVE);
    await engine.start();
    const metrics = await runUntil(time, engine.sendText('Shapes?'));
    const units = parseUnits(FIVE);
    const expected = [
      { unit: 0, word: 1, verb: 'show', target: 'dot' },
      { unit: 2, word: 3, verb: 'show', target: 'tri' },
    ];
    expect(cues.map((c) => [c.verb, c.args[0], c.status])).toEqual([
      ['show', 'dot', 'fired'],
      ['show', 'tri', 'fired'],
    ]);
    expected.forEach((e, i) => {
      const unit = units[e.unit];
      const plan = fakePlan(unit?.speech ?? '');
      const wordStart = (audio.plays[e.unit]?.start as number) - 10 + (plan.words[e.word]?.start as number);
      const cue = cues[i] as CueEvent;
      expect(cue.time).toBeCloseTo(wordStart, 9);
      expect(Math.abs(cue.error)).toBeLessThan(0.002);
      expect(cue.word).toBe((unit?.firstWord ?? 0) + e.word);
      expect(s.valueAt(e.target, 'opacity', cue.time - 0.01)).toBe(0);
      expect(s.valueAt(e.target, 'opacity', cue.time + 0.4)).toBe(1);
    });
    expect(metrics.cues.fired).toBe(2);
    expect(metrics.cues.p95Ms).not.toBeNull();
    expect(metrics.cues.p95Ms as number).toBeLessThan(2);
  });

  it('holds the narration at the sentence boundary until a late asset is ready, then fires its cue on its word', async () => {
    const reply = 'First comes a dot. Here is a {image pic /pic.png 640 360 200 200}picture of it. Done.';
    const { time, audio, engine, cues, states, scene: s } = setup(reply, { loadAsset: () => 4.0 });
    await engine.start();
    const metrics = await runUntil(time, engine.sendText('Show me.'));
    expect(audio.plays).toHaveLength(3);
    const [first, second, third] = audio.plays;
    // The asset was asked for when the cue was parsed (at 10.0) and is ready at 14.0, after the first sentence.
    expect(second?.start as number).toBeGreaterThanOrEqual(14 - 1e-9);
    expect(second?.start as number).toBeLessThan(14.05);
    expect(first?.end as number).toBeLessThan(13.4);
    expect(states).toContain('holding');
    expect(metrics.holds).toBe(1);
    expect(metrics.waited).toBeCloseTo(0.6, 6);
    expect(metrics.held).toBeCloseTo((second?.start as number) - (first?.end as number) - 0.6, 6);
    // The cue is not early: it fires on "picture", inside the second sentence, not where the boundary was.
    const plan = fakePlan(parseUnits(reply)[1]?.speech ?? '');
    const cue = cues.find((c) => c.verb === 'image') as CueEvent;
    expect(cue.status).toBe('fired');
    expect(cue.time).toBeCloseTo((second?.start as number) - 10 + (plan.words[3]?.start as number), 9);
    expect(s.ir.assets.pic).toEqual({ kind: 'image', src: '/pic.png' });
    expect(third?.start).toBeCloseTo(second?.end as number, 9);
  });

  it('only waits, without a hold, when the asset is ready within 600 ms of the boundary', async () => {
    const reply = 'First comes a dot. Here is a {image pic /pic.png 640 360 200 200}picture. Done.';
    // The asset is ready 0.3 s after the first sentence ends.
    const end = 10 + 0.05 + 0.03 + fakePlan('First comes a dot.').duration;
    const { time, engine, audio } = setup(reply, { loadAsset: () => end - 10 + 0.3 });
    await engine.start();
    const metrics = await runUntil(time, engine.sendText('Show me.'));
    expect(audio.plays[0]?.end).toBeCloseTo(end, 6);
    expect(metrics.holds).toBe(0);
    expect(metrics.waited).toBeGreaterThan(0.29);
    expect(metrics.waited).toBeLessThan(0.6);
    expect(audio.plays[1]?.start as number).toBeGreaterThanOrEqual(end + 0.3 - 1e-9);
  });

  it('barge-in fades out within 80 ms, cancels queued speech and cues, keeps the scene, and tells the model where', async () => {
    const reply = FIVE;
    const { time, audio, speech, model, engine, cues, scene: s } = setup([reply, 'Yes. {pulse dot}Look here.']);
    await engine.start();
    const turn = engine.sendText('Shapes?');
    // Run until the second sentence has played for 0.3 s.
    for (
      let i = 0;
      i < 200 && !(audio.plays.length >= 2 && time.now() > (audio.plays[1]?.start as number) + 0.3);
      i++
    ) {
      await time.advance(0.01);
    }
    const requestsBefore = speech.requests.length;
    const playsBefore = audio.plays.length;
    const now = time.now();
    const info = engine.interrupt();
    const metrics = await turn;
    expect(info).not.toBeNull();
    // Fade: ramp to 0 over 80 ms from now, and nothing sounds after it.
    expect(audio.fades).toEqual([{ group: 'turn-1', from: now, to: now + 0.08 }]);
    expect(audio.soundingAt(now + 0.081)).toEqual([]);
    expect(audio.soundingAt(now + 0.04).map((x) => x.gain)[0]).toBeCloseTo(0.5, 6);
    // The word being heard: in "Two dots make a line." at 0.3 s into it.
    const plan = fakePlan(parseUnits(reply)[1]?.speech ?? '');
    const into = now - (audio.plays[1]?.start as number);
    const expectedWord =
      (parseUnits(reply)[1]?.firstWord as number) + plan.words.filter((w) => w.start <= into).length - 1;
    expect(info?.interruptedAt).toBe(expectedWord);
    expect(metrics).toMatchObject({ interrupted: true, interruptedAt: expectedWord });
    // Cues after the interruption are cancelled, the one before stays fired, and the scene keeps it.
    expect(cues.map((c) => [c.args[0], c.status])).toEqual([
      ['dot', 'fired'],
      ['tri', 'cancelled'],
    ]);
    await time.advance(3);
    expect(speech.requests.length).toBe(requestsBefore);
    expect(audio.plays.length).toBe(playsBefore);
    expect(s.valueAt('dot', 'opacity', time.now() - 10)).toBe(1);
    expect(s.valueAt('tri', 'opacity', time.now() - 10)).toBe(0);
    // The next turn's prompt carries { interruptedAt, sceneSummary }.
    const next = await runUntil(time, engine.sendText('Wait, what is a dot?'));
    const system = model.requests[1]?.system ?? '';
    expect(system).toContain(`"interruptedAt":${expectedWord}`);
    expect(system).toContain('"sceneSummary":{');
    expect(system).toMatch(/"id":"dot","type":"ellipse","bounds":\[380,340,40,40\],"visible":true/);
    expect(model.requests[1]?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(next.interrupted).toBe(false);
    expect(cues.at(-1)).toMatchObject({ verb: 'pulse', status: 'fired' });
  });

  it('drops the cue of an asset that fails, without holding the narration', async () => {
    const reply = 'First comes a dot. Here is a {image pic /pic.png 640 360 200 200}picture. Done.';
    const time = fakeTime(10);
    const audio = fakeAudioSink(time);
    const engine = omniEngine({
      model: { provider: fakeLlm({ script: [reply] }), model: 'fake' },
      speech: fakeProvider({ audio: 'silent', sampleRate: 16_000 }),
      audio,
      scene: scene(),
      timers: time.timers,
      loadAsset: () => Promise.reject(new Error('404')),
    });
    const errors: string[] = [];
    const cues: CueEvent[] = [];
    engine.on('error', (e) => errors.push(e.error.code));
    engine.on('cue', (c) => cues.push(c));
    await engine.start();
    const metrics = await runUntil(time, engine.sendText('Show me.'));
    expect(errors).toContain('OMNI_LIVE_ASSET');
    expect(cues[0]).toMatchObject({ verb: 'image', status: 'dropped', reason: 'asset "pic" is not ready' });
    expect(metrics).toMatchObject({ holds: 0, waited: 0, cues: { fired: 0, dropped: 1 } });
    expect(audio.plays[1]?.start).toBeCloseTo(audio.plays[0]?.end as number, 9);
  });

  it('voice detection interrupts on speech-start and sends the transcript on speech-end', async () => {
    const vad = scriptedVad();
    const { time, audio, speech, model, engine, states } = setup([FIVE, 'A dot is a point.'], {
      vad,
      heard: 'What is a dot?',
    });
    await engine.start();
    expect(vad.started).toBe(true);
    const first = engine.sendText('Shapes?');
    for (let i = 0; i < 300 && !(audio.plays.length > 0 && time.now() > (audio.plays[0]?.start as number) + 0.5); i++) {
      await time.advance(0.01);
    }
    vad.speechStart();
    expect((await first).interrupted).toBe(true);
    expect(engine.state).toBe('listening');
    expect(audio.fades).toHaveLength(1);
    await time.advance(0.8);
    vad.speechEnd({ sampleRate: 16_000, channels: [new Float32Array(8000)] });
    await time.advance(0.05);
    expect(speech.requests.some((r) => r.text.startsWith('transcribe audio/wav'))).toBe(true);
    expect(model.requests[1]?.messages.at(-1)).toEqual({ role: 'user', content: 'What is a dot?' });
    for (let i = 0; i < 400 && engine.state !== 'idle'; i++) await time.advance(0.05);
    expect(states).toEqual(expect.arrayContaining(['listening', 'thinking', 'speaking', 'idle']));
    await engine.dispose();
    expect(vad.started).toBe(false);
  });

  it('sending text while speaking interrupts first; dispose stops everything', async () => {
    const { time, engine, audio } = setup([FIVE, 'Sure.']);
    await engine.start();
    const first = engine.sendText('Shapes?');
    await time.advance(1);
    const second = engine.sendText('Stop.');
    expect((await first).interrupted).toBe(true);
    await runUntil(time, second);
    expect(audio.fades).toHaveLength(1);
    await engine.dispose();
    expect(engine.state).toBe('disposed');
    expect(() => engine.sendText('x')).toThrowError(expect.objectContaining({ code: 'OMNI_LIVE_DISPOSED' }));
  });

  it('goes on after a turn whose model call failed: the next request carries no empty assistant message', async () => {
    const time = fakeTime(10);
    const audio = fakeAudioSink(time, { lead: 0.03 });
    const speech = slowSpeech(time, 0.05);
    const model = fakeLlm({ script: [{ text: 'Back again. Here is a {show dot}dot.' }], chunkSize: 7 });
    let calls = 0;
    const flaky = {
      ...model,
      async *stream(request: Parameters<typeof model.stream>[0]) {
        if (calls++ === 0) throw new TypeError('Failed to fetch');
        yield* model.stream(request);
      },
    };
    const engine = omniEngine({
      model: { provider: flaky, model: 'fake' },
      speech: speech.provider,
      audio,
      scene: scene(),
      timers: time.timers,
    });
    const errors: string[] = [];
    engine.on('error', (e) => errors.push(e.error.code));
    await engine.start();
    await runUntil(time, engine.sendText('Hello?'));
    expect(errors).toEqual(['OMNI_LIVE_MODEL']);
    await runUntil(time, engine.sendText('Hello again?'));
    expect(errors).toEqual(['OMNI_LIVE_MODEL']);
    const sent = model.requests[0]?.messages ?? [];
    expect(sent.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(sent.every((m) => (m.content?.length ?? 0) > 0)).toBe(true);
  });

  it('records what was heard: segments in session time, cut where the viewer interrupted', async () => {
    const { time, engine, audio } = setup(FIVE);
    await engine.start();
    const turn = engine.sendText('Shapes?');
    for (
      let i = 0;
      i < 800 && !(audio.plays.length >= 3 && time.now() > (audio.plays[2]?.start as number) + 0.2);
      i++
    ) {
      await time.advance(0.01);
    }
    const info = engine.interrupt();
    await turn;
    const rec = engine.recording();
    expect(rec.segments.map((x) => x.turn)).toEqual([1, 1, 1]);
    expect(rec.segments[0]?.start).toBeCloseTo((audio.plays[0]?.start as number) - 10, 9);
    expect(rec.segments[2]?.cut).toBeCloseTo(info?.at as number, 9);
    expect(rec.segments[2]?.fade).toBe(0.08);
    expect(rec.scene.log.length).toBeGreaterThan(0);
  });
});
