/**
 * The hosted engine with a lesson plan (T21d): the platform's own model writes the replies, so the only things the
 * page has are the playback-paced transcript, the agent's state and the `goto_step` tool. On a fake room and a fake
 * clock this covers keyword cues firing on the transcript (and how long after the phrase), a step move that waits
 * for the narration, the board completing at the end of a step and when the call ends, a barge-in, and Arabic.
 */
import { composition, rect } from '@omni/core';
import { describe, expect, it } from 'vitest';
import type { CueEvent, InterruptInfo, ToolEvent, TurnMetrics } from '../engine/types.ts';
import { liveScene } from '../scene/live-scene.ts';
import { type FakeTime, fakeTime } from '../time.ts';
import { type FakeRoom, fakeChannel, fakeRoom } from './fake-room.ts';
import { hostedEngine } from './hosted-engine.ts';
import type { LessonPlan } from './plan.ts';
import type { LessonOptions, StepInfo } from './plan-runner.ts';

const IDS = ['tri', 'base', 'height', 'formula'] as const;

const board = () =>
  liveScene({
    base: composition({
      id: 'board',
      width: 1280,
      height: 720,
      fps: 30,
      duration: 1,
      children: [
        rect({ id: 'bg', x: 640, y: 360, width: 1280, height: 720, fill: '#0b1026' }),
        ...IDS.map((id, i) =>
          rect({ id, x: 200 + i * 250, y: 360, width: 160, height: 160, fill: '#38bdf8', opacity: 0 }),
        ),
      ],
    }),
  });

const PLAN: LessonPlan = {
  steps: [
    {
      id: 'shape',
      title: { en: 'The shape', ar: 'الشكل' },
      visuals: [
        { id: 'tri', cues: [['show', 'tri']], say: { en: ['triangle'], ar: ['المثلث'] } },
        { id: 'base', cues: [['show', 'base']], say: { en: ['the base'], ar: ['القاعدة'] } },
      ],
    },
    {
      id: 'area',
      title: { en: 'The area', ar: 'المساحة' },
      visuals: [
        { id: 'height', cues: [['show', 'height']], say: { en: ['the height'], ar: ['الارتفاع'] } },
        {
          id: 'formula',
          cues: [['show', 'formula']],
          say: { en: ['half the base times the height'], ar: ['نصف القاعدة في الارتفاع'] },
        },
      ],
    },
  ],
};

type Setup = { lang?: string; lesson?: Partial<LessonOptions> };

function setup({ lang = 'en', lesson = {} }: Setup = {}) {
  const time: FakeTime = fakeTime(5);
  const room: FakeRoom = fakeRoom();
  const channel = fakeChannel();
  const scene = board();
  const steps: StepInfo[] = [];
  const engine = hostedEngine({
    room,
    connection: { url: 'wss://room.test', token: 'join-token-for-tests' },
    channel,
    scene,
    clock: time.clock,
    timers: time.timers,
    lang,
    lesson: { plan: PLAN, onStep: (s) => steps.push(s), ...lesson },
  });
  const cues: CueEvent[] = [];
  const tools: ToolEvent[] = [];
  const metrics: TurnMetrics[] = [];
  const interrupts: InterruptInfo[] = [];
  const errors: string[] = [];
  engine.on('cue', (c) => cues.push(c));
  engine.on('tool', (t) => tools.push(t));
  engine.on('metrics', (m) => metrics.push(m));
  engine.on('interrupt', (i) => interrupts.push(i));
  engine.on('error', (e) => errors.push(e.error.code));
  /** Nodes of the board that are on screen now. */
  const shown = () => IDS.filter((id) => scene.valueAt(id, 'opacity', engine.time + 1) === 1);
  const wait = async (seconds: number) => {
    await time.advance(seconds);
    await time.settle();
  };
  /** The agent speaks a segment: each piece arrives `gap` seconds after the last. */
  const speak = async (pieces: string[], gap = 0.25) => {
    const stream = room.openTranscript();
    for (const piece of pieces) {
      await wait(gap);
      stream.write(piece);
      await time.settle();
    }
    return stream;
  };
  const tool = async (callId: string, name: string, params: Record<string, unknown>) => {
    room.sendAgentEvent({ type: 'client_tool.call', callId, toolName: name, params });
    await time.settle();
  };
  const result = (callId: string) => room.published.find((p) => p.message.callId === callId)?.message;
  return {
    time,
    room,
    channel,
    scene,
    engine,
    cues,
    tools,
    metrics,
    interrupts,
    errors,
    steps,
    shown,
    wait,
    speak,
    tool,
    result,
  };
}

const words = (text: string) => text.split(' ').map((w) => `${w} `);

describe('hostedEngine with a lesson plan', () => {
  it('shows each visual when its phrase has been heard, and not before, and tells the phrase and its delay', async () => {
    const t = setup();
    await t.engine.start();
    const turn = t.engine.sendText('Teach me about triangles.');
    t.room.setAgentState('thinking');
    t.room.setAgentState('speaking');
    const stream = t.room.openTranscript();
    for (const piece of words('Let us draw a')) {
      await t.wait(0.25);
      stream.write(piece);
    }
    expect(t.shown()).toEqual([]);
    await t.wait(0.25);
    stream.write('triangle ');
    await t.time.settle();
    expect(t.shown()).toEqual(['tri']);
    for (const piece of words('with three sides. Look at the')) {
      await t.wait(0.25);
      stream.write(piece);
    }
    expect(t.shown()).toEqual(['tri']);
    await t.wait(0.25);
    stream.write('base ');
    await t.time.settle();
    expect(t.shown()).toEqual(['tri', 'base']);
    stream.close();
    t.room.setAgentState('listening');
    await t.time.settle();
    const m = await turn;
    expect(m).toMatchObject({ turn: 1, engine: 'hosted', interrupted: false, cues: { fired: 2, dropped: 0 } });
    expect(t.cues.map((c) => [c.verb, c.args, c.status, c.reason])).toEqual([
      ['show', ['tri'], 'fired', 'phrase "triangle"'],
      ['show', ['base'], 'fired', 'phrase "the base"'],
    ]);
    // Each word came whole (a space after it), so the delay after the phrase is the time to run the cue.
    expect(t.cues.every((c) => c.error <= 0.001)).toBe(true);
    expect(t.errors).toEqual([]);
    expect(t.steps.map((s) => s.index)).toEqual([0]);
  });

  it('waits a moment for the end of a word, then counts it, so the delay after the phrase is the wait', async () => {
    const t = setup();
    await t.engine.start();
    void t.engine.sendText('Go.');
    t.room.setAgentState('speaking');
    const stream = t.room.openTranscript();
    for (const piece of [' a', ' triangle']) {
      await t.wait(0.2);
      stream.write(piece);
    }
    await t.time.settle();
    expect(t.shown()).toEqual([]);
    // Nothing follows the word: 120 ms later it counts.
    await t.wait(0.119);
    expect(t.shown()).toEqual([]);
    await t.wait(0.02);
    expect(t.shown()).toEqual(['tri']);
    expect(t.cues).toHaveLength(1);
    expect(t.cues[0]?.error).toBeGreaterThanOrEqual(0.119);
    expect(t.cues[0]?.error).toBeLessThan(0.16);
    stream.close();
  });

  it('answers a step change at once and moves the board only when the narration has caught up', async () => {
    const t = setup();
    await t.engine.start();
    void t.engine.sendText('Go.');
    t.room.setAgentState('speaking');
    const stream = await t.speak(words('A triangle has a base and'));
    expect(t.shown()).toEqual(['tri']);
    // The model's call arrives while the sentence before it is still being spoken.
    await t.tool('call-1', 'goto_step', { step: 2 });
    expect(t.result('call-1')).toMatchObject({
      type: 'client_tool.result',
      callId: 'call-1',
      result: { step: 2, of: 2, id: 'area', title: 'The area', ended: false },
    });
    await t.wait(2);
    // Nothing moved: the base was never said and the segment is still open.
    expect(t.shown()).toEqual(['tri']);
    expect(t.steps.map((s) => s.index)).toEqual([0]);
    stream.write('a bottom. ');
    await t.time.settle();
    stream.close();
    await t.time.settle();
    // The segment is over, but the agent is still speaking, and then thinking about what comes next: the board waits.
    expect(t.shown()).toEqual(['tri']);
    t.room.setAgentState('thinking');
    await t.wait(3);
    expect(t.shown()).toEqual(['tri']);
    t.room.setAgentState('listening');
    await t.time.settle();
    // The reply is over: the rest of step one is shown, and the lesson is in step two.
    expect(t.shown()).toEqual(['tri', 'base']);
    expect(t.cues.map((c) => [c.args[0], c.reason])).toEqual([
      ['tri', 'phrase "triangle"'],
      ['base', 'step end'],
    ]);
    expect(t.steps.map((s) => [s.index, s.number, s.of, s.title])).toEqual([
      [0, 1, 2, 'The shape'],
      [1, 2, 2, 'The area'],
    ]);
    expect(t.tools).toHaveLength(1);
    expect(t.tools[0]).toMatchObject({ name: 'goto_step', arguments: { step: 2 } });
    expect(t.errors).toEqual([]);
  });

  it('moves the board after a short grace when nothing is being said, unless speech begins in it', async () => {
    const t = setup();
    await t.engine.start();
    void t.engine.sendText('Go.');
    t.room.setAgentState('listening');
    await t.tool('call-1', 'goto_step', { step: 'area' });
    await t.wait(0.5);
    expect(t.shown()).toEqual([]);
    await t.wait(0.25);
    // Nothing was open and the agent was idle: step one's visuals are shown at the move.
    expect(t.shown()).toEqual(['tri', 'base']);

    const u = setup();
    await u.engine.start();
    void u.engine.sendText('Go.');
    u.room.setAgentState('listening');
    await u.tool('call-1', 'goto_step', { step: 2 });
    await u.wait(0.4);
    // The narration before the call begins inside the grace: the board waits for it to end.
    u.room.setAgentState('speaking');
    const stream = await u.speak(words('A triangle and'));
    await u.wait(1);
    expect(u.shown()).toEqual(['tri']);
    stream.close();
    u.room.setAgentState('listening');
    await u.time.settle();
    expect(u.shown()).toEqual(['tri', 'base']);
  });

  it('keeps the board where it is while the model is still thinking, however long the voice takes to begin', async () => {
    // What a real lesson showed (Arabic): the model wrote goto_step first, and the first words came 1.4 s later.
    const t = setup({ lang: 'ar' });
    await t.engine.start();
    void t.engine.sendText('من فضلك ابدأ الدرس.');
    t.room.setAgentState('thinking');
    await t.tool('call-1', 'goto_step', { step: 2 });
    await t.wait(1.4);
    // Past the grace, and the agent is still thinking: nothing is shown before its words are said.
    expect(t.shown()).toEqual([]);
    expect(t.cues).toEqual([]);
    t.room.setAgentState('speaking');
    const stream = await t.speak(words('هذا مثلث وله قاعدة'));
    // The phrases fire by their words, in the order of the plan.
    expect(t.cues.map((c) => [c.args[0], c.reason])).toEqual([
      ['tri', 'phrase "المثلث"'],
      ['base', 'phrase "القاعدة"'],
    ]);
    stream.close();
    t.room.setAgentState('thinking');
    await t.wait(2);
    expect(t.steps.map((s) => s.index)).toEqual([0]);
    t.room.setAgentState('listening');
    await t.time.settle();
    // The reply is over: the lesson is in step two, and nothing was shown that was not said.
    expect(t.steps.at(-1)).toMatchObject({ index: 1, id: 'area' });
    expect(t.cues.every((c) => c.reason?.startsWith('phrase'))).toBe(true);
  });

  it('moves the board after the longest wait even if the segment never closes', async () => {
    const t = setup({ lesson: { stepMaxWaitMs: 3000 } });
    await t.engine.start();
    void t.engine.sendText('Go.');
    t.room.setAgentState('speaking');
    await t.speak(words('A triangle'));
    await t.tool('call-1', 'goto_step', { step: 2 });
    await t.wait(2.9);
    expect(t.shown()).toEqual(['tri']);
    await t.wait(0.2);
    expect(t.shown()).toEqual(['tri', 'base']);
  });

  it('shows everything on goto_step "end", and refuses a step that does not exist with a result the model can use', async () => {
    const t = setup();
    await t.engine.start();
    void t.engine.sendText('Go.');
    await t.tool('call-bad', 'goto_step', { step: 9 });
    expect(t.result('call-bad')).toMatchObject({ isError: true });
    expect(JSON.stringify(t.result('call-bad'))).toContain('steps 1 to 2');
    expect(t.errors).toEqual(['OMNI_LIVE_TOOL']);
    expect(t.tools[0]?.error).toContain('no step 9');
    expect(t.shown()).toEqual([]);
    await t.tool('call-end', 'goto_step', { step: 'end' });
    expect(t.result('call-end')).toMatchObject({ result: { step: 2, of: 2, id: null, title: null, ended: true } });
    await t.wait(1);
    expect(t.shown()).toEqual(['tri', 'base', 'height', 'formula']);
    expect(t.steps.at(-1)).toMatchObject({ index: 2, id: 'end' });
  });

  it('completes the board when the call ends', async () => {
    const t = setup();
    await t.engine.start();
    void t.engine.sendText('Go.');
    t.room.setAgentState('speaking');
    await t.speak(words('A triangle'));
    expect(t.shown()).toEqual(['tri']);
    await t.room.disconnect();
    expect(t.shown()).toEqual(['tri', 'base', 'height', 'formula']);
  });

  it('keeps the transcript, the turn and its metrics as for any hosted reply', async () => {
    const t = setup();
    const transcripts: string[] = [];
    t.engine.on('transcript', (e) => transcripts.push(`${e.role}:${e.final ? 'final' : 'live'}:${e.text}`));
    await t.engine.start();
    const turn = t.engine.sendText('Hi');
    t.room.setAgentState('speaking');
    const stream = await t.speak(words('Hello there. A triangle.'));
    stream.close();
    t.room.setAgentState('listening');
    await t.time.settle();
    const m = await turn;
    expect(m.words).toBe(4);
    expect(m.firstAudio).toBeGreaterThan(0);
    expect(transcripts[0]).toBe('user:final:Hi');
    expect(transcripts.at(-1)).toBe('assistant:final:Hello there. A triangle.');
    // A second segment is part of the same turn while the agent keeps speaking.
    const again = t.engine.sendText('More');
    t.room.setAgentState('speaking');
    const second = await t.speak(words('The base.'));
    second.close();
    t.room.setAgentState('listening');
    await t.time.settle();
    expect((await again).turn).toBe(2);
    expect(t.shown()).toEqual(['tri', 'base']);
  });

  it('treats the viewer speaking over the agent as an interruption, and keeps showing later phrases', async () => {
    const t = setup();
    await t.engine.start();
    const turn = t.engine.sendText('Go.');
    t.room.setAgentState('speaking');
    await t.speak(words('A triangle is'));
    expect(t.shown()).toEqual(['tri']);
    const viewer = t.room.openTranscript({ identity: 'viewer' });
    viewer.write('wait ');
    await t.time.settle();
    expect(t.interrupts).toHaveLength(1);
    expect(t.interrupts[0]).toMatchObject({ turn: 1, heard: 'A triangle is' });
    expect((await turn).interrupted).toBe(true);
    viewer.write('why');
    viewer.close();
    t.room.setAgentState('thinking');
    t.room.setAgentState('speaking');
    await t.time.settle();
    const next = await t.speak(words('Because the base is'));
    next.close();
    await t.time.settle();
    expect(t.shown()).toEqual(['tri', 'base']);
  });

  it('ignores say, cue and reply-end events from the session channel', async () => {
    const t = setup();
    await t.engine.start();
    t.channel.push({ type: 'say', reply: 'r', offset: 0, text: 'A triangle.' });
    t.channel.push({ type: 'cue', reply: 'r', index: 0, offset: 2, verb: 'show', args: ['tri'], edge: 'start' });
    t.channel.push({ type: 'reply-end', reply: 'r', length: 11 });
    await t.time.settle();
    expect(t.cues).toEqual([]);
    expect(t.shown()).toEqual([]);
  });

  it('runs an Arabic lesson: diacritics and the article do not matter', async () => {
    const t = setup({ lang: 'ar' });
    await t.engine.start();
    void t.engine.sendText('من فضلك ابدأ الدرس.');
    t.room.setAgentState('speaking');
    const stream = await t.speak(words('هَذا هُوَ المُثَلَّثُ وله قاعِدَةٌ'));
    stream.close();
    await t.time.settle();
    expect(t.shown()).toEqual(['tri', 'base']);
    await t.tool('call-1', 'goto_step', { step: 2 });
    expect(t.result('call-1')).toMatchObject({ result: { step: 2, id: 'area', title: 'المساحة' } });
    t.room.setAgentState('thinking');
    await t.wait(1);
    const second = await t.speak(words('ثم نصف القاعدة في الارتفاع'));
    second.close();
    await t.time.settle();
    // "الارتفاع" ends the formula's phrase and is the height's own: it is shown, and the formula waits for its words
    // to be said again, or for the end of the lesson.
    expect(t.shown()).toEqual(['tri', 'base', 'height']);
    t.room.setAgentState('listening');
    await t.tool('call-2', 'goto_step', { step: 'end' });
    await t.wait(1);
    expect(t.shown()).toEqual(['tri', 'base', 'height', 'formula']);
    expect(t.errors).toEqual([]);
  });

  it('refuses a lesson plan with no phrase in the lesson language', () => {
    expect(() => setup({ lang: 'fr' })).toThrow(/no trigger phrase in "fr"/);
  });
});
