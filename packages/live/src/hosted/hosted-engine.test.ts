/**
 * The hosted engine on a fake LiveKit room and a fake clock. The fixture is a
 * scripted platform: the endpoint's spoken text and cues go to the session
 * channel (cut by the same stripper the studio route uses), and the agent's
 * transcript streams paced to a scripted audio timeline (per word, or in
 * groups of up to three words, with network jitter). Covered: cue firing on
 * the paced transcript, a barge-in mid-segment that cancels the cues past it,
 * client tools under the 64 KB limit, and the pacing cue error against the
 * scripted audio.
 */
import { composition, ellipse, rect } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { percentile } from '../engine/metrics.ts';
import type { CueEvent, InterruptInfo, LiveState, ToolEvent, TurnMetrics } from '../engine/types.ts';
import { liveScene } from '../scene/live-scene.ts';
import { type FakeTime, fakeTime } from '../time.ts';
import { cueTarget, wordsOf } from './align.ts';
import { type FakeChannel, type FakeRoom, type FakeTranscript, fakeChannel, fakeRoom } from './fake-room.ts';
import { hostedEngine } from './hosted-engine.ts';
import { MAX_CLIENT_MESSAGE_BYTES } from './protocol.ts';
import { stripCueScript } from './strip.ts';

/** A seeded generator for the fixture's jitter (tests never use unseeded randomness either). */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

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
        ellipse({ id: 'dot', x: 300, y: 360, width: 40, height: 40, fill: '#f59e0b', opacity: 0 }),
        rect({ id: 'tri', x: 640, y: 360, width: 200, height: 200, fill: '#38bdf8', opacity: 0 }),
        rect({ id: 'sq', x: 980, y: 360, width: 160, height: 160, fill: '#a78bfa', opacity: 0 }),
      ],
    }),
  });

type Env = { time: FakeTime; room: FakeRoom; channel: FakeChannel; rng: () => number };

type Pacing = 'word' | 'group';

/** Session time 0 on the fake clock: the engine starts there. */
const SESSION_START = 5;

/** A scripted platform: replies published to the channel, then spoken with a paced transcript. */
function platform(env: Env) {
  const timeline: { at: number; seq: number; run: () => void }[] = [];
  /** Absolute true time of each cue's word, by `<reply>:<index>`. */
  const truth = new Map<string, number>();
  let seq = 0;
  const add = (at: number, run: () => void) => timeline.push({ at, seq: seq++, run });
  return {
    truth,
    add,
    state(at: number, value: string) {
      add(at, () => env.room.setAgentState(value));
    },
    /** The endpoint publishes `script` at `at`; the agent speaks it from `at + 0.35`. Returns when speech ends or is cut. */
    reply(id: string, script: string, at: number, o: { pacing: Pacing; cutAfterWord?: number }): number {
      const { text, cues } = stripCueScript(script);
      add(at, () => {
        let sent = 0;
        for (let i = 0; i < text.length; i += 24) {
          env.channel.push({ type: 'say', reply: id, offset: i, text: text.slice(i, i + 24) });
          for (const c of cues)
            if (c.offset >= sent && c.offset < i + 24) env.channel.push({ type: 'cue', reply: id, ...c });
          sent = i + 24;
        }
        for (const c of cues) if (c.offset >= sent) env.channel.push({ type: 'cue', reply: id, ...c });
        env.channel.push({ type: 'reply-end', reply: id, length: text.length });
      });
      const words = wordsOf(text);
      const speakAt = at + 0.35;
      add(speakAt - 0.05, () => env.room.setAgentState('speaking'));
      const starts: number[] = [];
      const ends: number[] = [];
      let t = speakAt;
      for (const w of words) {
        const dur = (w.end - w.start) * 0.062 * (0.8 + 0.4 * env.rng());
        starts.push(t);
        ends.push(t + dur);
        // Voices pause after sentences (0.17 to 0.33 s) and clauses (0.05 to 0.13 s).
        const pause = /[.!?]$/.test(w.text)
          ? 0.17 + 0.16 * env.rng()
          : /[,;:]$/.test(w.text)
            ? 0.05 + 0.08 * env.rng()
            : 0;
        t += dur + 0.05 + pause;
      }
      for (const c of cues) {
        const k = cueTarget(words, c.offset, c.edge);
        const base =
          k < 0
            ? c.edge === 'end'
              ? (starts[0] as number)
              : (ends[ends.length - 1] as number)
            : c.edge === 'start'
              ? (starts[k] as number)
              : (ends[k] as number);
        truth.set(`${id}:${c.index}`, base + c.delay);
      }
      const last = o.cutAfterWord ?? words.length - 1;
      let stream: FakeTranscript | null = null;
      let i = 0;
      while (i <= last) {
        const n = o.pacing === 'word' ? 1 : 1 + Math.floor(env.rng() * 3);
        const group = words.slice(i, Math.min(i + n, last + 1));
        const delta = `${group.map((w) => w.text).join(' ')} `;
        add((starts[i] as number) + 0.02 + 0.03 * env.rng(), () => {
          stream ??= env.room.openTranscript();
          stream.write(delta);
        });
        i += n;
      }
      const end = o.cutAfterWord === undefined ? (ends[last] as number) + 0.03 : (starts[last + 1] as number);
      add(end, () => stream?.close());
      return end;
    },
    /** The viewer says `text` from `at`, final `seconds` later. */
    user(at: number, text: string, seconds = 0.8) {
      let stream: FakeTranscript | null = null;
      add(at, () => {
        stream = env.room.openTranscript({ identity: 'viewer' });
        stream.write(`${text.split(' ')[0]} `);
      });
      add(at + seconds, () => {
        stream?.write(text.split(' ').slice(1).join(' '));
        stream?.close();
      });
    },
    tool(at: number, id: string, name: string, args: Record<string, unknown> = {}) {
      add(at, () => env.room.sendAgentEvent({ type: 'client_tool.call', callId: id, toolName: name, params: args }));
    },
    async run() {
      timeline.sort((a, b) => a.at - b.at || a.seq - b.seq);
      for (const e of timeline.splice(0)) {
        await env.time.advance(Math.max(0, e.at - env.time.now()));
        e.run();
        await env.time.settle();
      }
      await env.time.advance(0.5);
    },
  };
}

function setup(seed = 7) {
  const time = fakeTime(SESSION_START);
  const room = fakeRoom();
  const channel = fakeChannel();
  const scene = board();
  const env: Env = { time, room, channel, rng: lcg(seed) };
  const shots: string[] = [];
  const engine = hostedEngine({
    room,
    connection: { url: 'wss://room.test', token: 'join-token-for-tests' },
    channel,
    scene,
    clock: time.clock,
    timers: time.timers,
    snapshot: async (source) => {
      shots.push(source);
      return { mime: 'image/jpeg', data: 'AAAA', width: 640, height: 360 };
    },
    gotoStep: (step) => ({ step, title: `Step ${step}` }),
    tools: {
      big_list: () => ({ nodes: Array.from({ length: 4000 }, (_, i) => ({ id: `n${i}`, label: 'x'.repeat(20) })) }),
      huge: () => 'y'.repeat(100_000),
    },
  });
  const cues: CueEvent[] = [];
  const metrics: TurnMetrics[] = [];
  const interrupts: InterruptInfo[] = [];
  const tools: ToolEvent[] = [];
  const states: LiveState[] = [];
  const errors: string[] = [];
  engine.on('cue', (c) => cues.push(c));
  engine.on('metrics', (m) => metrics.push(m));
  engine.on('interrupt', (i) => interrupts.push(i));
  engine.on('tool', (t) => tools.push(t));
  engine.on('state', (s) => states.push(s.state));
  engine.on('error', (e) => errors.push(e.error.code));
  return { env, engine, scene, cues, metrics, interrupts, tools, states, errors, shots, sim: platform(env) };
}

/** Fire error in ms of each fired cue against the scripted audio (session times on both sides). */
function errorsMs(cues: CueEvent[], truth: Map<string, number>, keyOf: (c: CueEvent) => string, start: number) {
  return cues
    .filter((c) => c.status === 'fired')
    .map((c) => {
      const t = truth.get(keyOf(c));
      if (t === undefined) throw new Error(`no truth for ${keyOf(c)}`);
      return Math.round((c.at - (t - start)) * 1000);
    });
}

describe('hostedEngine', () => {
  it('fires cues on the paced transcript, cancels those past a barge-in, and runs client tools', async () => {
    const { env, engine, scene, cues, metrics, interrupts, tools, shots, errors, sim } = setup();
    await engine.start();
    expect(env.room.connected).toBe(true);
    expect(env.room.microphone).toBe(true);
    expect(env.channel.sent[0]).toMatchObject({ type: 'summary', summary: { width: 1280 } });
    const t0 = env.time.now();

    // Turn 1, typed: a reply, a scene_state tool call, then a second reply after the tool.
    const turn1 = engine.sendText('How do I find the area of a triangle?');
    expect(env.room.published[0]?.message).toEqual({
      type: 'user.message',
      text: 'How do I find the area of a triangle?',
    });
    sim.state(t0 + 0.05, 'thinking');
    const endA = sim.reply(
      'A',
      'Here is a {show tri}triangle. Its base runs {show dot}along the bottom, {pulse tri @end}and its height goes up.',
      t0 + 0.3,
      { pacing: 'word' },
    );
    sim.state(endA + 0.05, 'thinking');
    sim.tool(endA + 0.1, 'call-1', 'scene_state');
    const endB = sim.reply('B', 'The area is {color tri #f97316}half of base times {pulse tri}height.', endA + 0.6, {
      pacing: 'group',
    });
    sim.state(endB + 0.1, 'listening');
    await sim.run();
    const m1 = await turn1;
    expect(m1).toMatchObject({ turn: 1, engine: 'hosted', interrupted: false, cues: { fired: 5, cancelled: 0 } });
    expect(m1.firstAudio).toBeGreaterThan(0.35);
    expect(m1.firstAudio).toBeLessThan(0.75);
    expect(m1.words).toBe(23);
    expect(scene.valueAt('tri', 'opacity', engine.time)).toBeCloseTo(1, 3);
    // The tool result went back on client-event with the call id, and the scene state lists the nodes.
    const result1 = env.room.published.find((p) => p.message.callId === 'call-1');
    expect(result1?.topic).toBe('client-event');
    expect(result1?.message.type).toBe('client_tool.result');
    expect(((result1?.message.result ?? { nodes: [] }) as { nodes: { id: string }[] }).nodes.map((n) => n.id)).toEqual([
      'bg',
      'dot',
      'tri',
      'sq',
    ]);
    // Summaries follow the fired cues, so the endpoint reads the board as it is.
    const lastSummary = env.channel.sent.filter((s) => s.type === 'summary').at(-1) as {
      summary: { nodes: { id: string; visible: boolean }[] };
    };
    expect(lastSummary.summary.nodes.find((n) => n.id === 'tri')?.visible).toBe(true);

    // Turn 2, spoken: the viewer interrupts after "Each" (word 7); cues on later words are cancelled.
    const t1 = env.time.now();
    sim.user(t1 + 0.2, 'Show me a square.');
    sim.state(t1 + 1.05, 'thinking');
    const cutAt = sim.reply(
      'C',
      'Sure. A {show sq}square has four equal sides. {pulse sq}Each corner is a right angle, so {color sq #22c55e}its area is {pulse sq @end}side squared.',
      t1 + 1.2,
      { pacing: 'word', cutAfterWord: 7 },
    );
    sim.user(cutAt, 'Wait, why half?');
    sim.state(cutAt + 0.02, 'listening');
    sim.state(cutAt + 1.0, 'thinking');
    // Turn 3: tools first (the board is reset, a step is shown, a snapshot taken), then the answer.
    sim.tool(cutAt + 1.1, 'call-2', 'snapshot');
    sim.tool(cutAt + 1.15, 'call-3', 'goto_step', { step: 2 });
    sim.tool(cutAt + 1.2, 'call-4', 'reset_board');
    sim.tool(cutAt + 1.25, 'call-5', 'no_such_tool');
    sim.tool(cutAt + 1.3, 'call-6', 'big_list');
    sim.tool(cutAt + 1.35, 'call-7', 'huge');
    const endD = sim.reply(
      'D',
      'Because a {show tri}triangle is {pulse tri}half of a {show sq}rectangle.',
      cutAt + 1.6,
      {
        pacing: 'group',
      },
    );
    sim.state(endD + 0.1, 'listening');
    await sim.run();

    expect(metrics.map((m) => m.turn)).toEqual([1, 2, 3]);
    const m2 = metrics[1] as TurnMetrics;
    expect(m2).toMatchObject({ interrupted: true, interruptedAt: 7, cues: { fired: 2, cancelled: 2 } });
    expect(interrupts).toHaveLength(1);
    expect(interrupts[0]).toMatchObject({
      turn: 2,
      interruptedAt: 7,
      heard: 'Sure. A square has four equal sides. Each',
    });
    const c2 = cues.filter((c) => c.turn === 2);
    expect(c2.map((c) => [c.verb, c.status, c.word])).toEqual([
      ['show', 'fired', 2],
      ['pulse', 'fired', 7],
      ['color', 'cancelled', 14],
      ['pulse', 'cancelled', 16],
    ]);
    const m3 = metrics[2] as TurnMetrics;
    expect(m3).toMatchObject({ interrupted: false, cues: { fired: 3, cancelled: 0, dropped: 0 } });

    // Client tools: every call answered under the 64 KB limit, errors reported as error results.
    expect(tools.map((t) => [t.id, t.name, t.truncated, t.error === undefined])).toEqual([
      ['call-1', 'scene_state', false, true],
      ['call-2', 'snapshot', false, true],
      ['call-3', 'goto_step', false, true],
      ['call-4', 'reset_board', false, true],
      ['call-5', 'no_such_tool', false, false],
      ['call-6', 'big_list', true, true],
      ['call-7', 'huge', true, false],
    ]);
    for (const p of env.room.published) expect(p.bytes).toBeLessThanOrEqual(MAX_CLIENT_MESSAGE_BYTES);
    const byId = (id: string) => env.room.published.find((p) => p.message.callId === id)?.message ?? {};
    expect(shots).toEqual(['canvas']);
    expect(env.channel.sent).toContainEqual({ type: 'snapshot', id: 'snap-1', mime: 'image/jpeg', data: 'AAAA' });
    expect(byId('call-2').result).toMatchObject({ snapshot: 'snap-1', width: 640 });
    expect(byId('call-3').result).toEqual({ step: 2, title: 'Step 2' });
    expect(byId('call-4').result).toEqual({ cleared: 0 });
    expect(byId('call-5')).toMatchObject({
      type: 'client_tool.result',
      isError: true,
      result: { error: expect.any(String) },
    });
    const big = byId('call-6').result as { truncated: boolean; totalNodes: number; nodes: unknown[] };
    expect(big).toMatchObject({ truncated: true, totalNodes: 4000 });
    expect(big.nodes.length).toBeGreaterThan(100);
    expect(byId('call-7')).toMatchObject({
      isError: true,
      result: { error: expect.stringContaining('message limit') },
    });
    expect(errors.filter((e) => e === 'OMNI_LIVE_TOOL')).toHaveLength(3);
    expect(errors.filter((e) => e !== 'OMNI_LIVE_TOOL')).toEqual([]);

    // The scripted audio says how far off each fired cue was (turn 1's cues 0 to 2 are reply A's, 3 and 4 B's).
    const keyOf = (c: CueEvent) =>
      c.turn === 1 ? (c.index < 3 ? `A:${c.index}` : `B:${c.index - 3}`) : `${c.turn === 2 ? 'C' : 'D'}:${c.index}`;
    const errs = errorsMs(cues, sim.truth, keyOf, SESSION_START);
    expect(errs.length).toBe(10);
    for (const e of errs) expect(Math.abs(e)).toBeLessThan(150);
    expect(engine.recording().scene).toBe(scene);
    await engine.dispose();
    expect(engine.state).toBe('disposed');
    expect(env.room.connected).toBe(false);
  });

  it('measures the transcript-pacing cue error over 24 cues, per-word and grouped chunks', async () => {
    const report: Record<string, { n: number; p50Ms: number | null; p95Ms: number | null; maxMs: number }> = {};
    for (const pacing of ['word', 'group'] as const) {
      const { env, engine, cues, sim } = setup(pacing === 'word' ? 11 : 13);
      await engine.start();
      const t0 = env.time.now();
      let at = t0 + 0.2;
      const lines = [
        'First we {show dot}mark a point, then {show tri}draw a triangle around it, and {pulse dot}look again.',
        'The {color tri #f97316}longest side is the base. {pulse dot}Trace it with me, {pulse tri @end}slowly.',
        'Next {show sq}comes the square, {pulse sq}with four corners, each {color sq #22c55e}a right angle.',
        'Compare {pulse tri}the two shapes, {pulse sq}side by side, and {hide dot}forget the point.',
        'Area counts {pulse sq +0.1s}unit squares. A {pulse tri}triangle covers {color tri #38bdf8}half of them.',
        'So the {pulse tri}formula is simple: {color tri #f97316}half, times the base, {pulse sq}times the height.',
        'Try a {show dot}new triangle now, {pulse dot}twice as tall, and {pulse tri @end}watch the area double.',
        'Well done. {hide sq}We can {pulse tri}stop here, or {color tri #22c55e}keep going with circles.',
      ];
      lines.forEach((line, i) => {
        sim.user(at, `Question number ${i + 1} please.`, 0.6);
        sim.state(at + 0.7, 'thinking');
        const end = sim.reply(`R${i}`, line, at + 0.9, { pacing });
        sim.state(end + 0.05, 'listening');
        at = end + 0.5;
      });
      await sim.run();
      const fired = cues.filter((c) => c.status === 'fired');
      expect(fired).toHaveLength(24);
      const errs = errorsMs(cues, sim.truth, (c) => `R${c.turn - 1}:${c.index}`, SESSION_START);
      const abs = errs.map(Math.abs);
      report[pacing] = {
        n: errs.length,
        p50Ms: percentile(abs, 50),
        p95Ms: percentile(abs, 95),
        maxMs: Math.max(...abs),
      };
      expect(percentile(abs, 95)).toBeLessThanOrEqual(150);
      await engine.dispose();
    }
    // Logged in docs/progress/entries/T21b.md.
    console.log(`hosted pacing cue error (|fire - word start|, ms): ${JSON.stringify(report)}`);
  });

  it('binds a transcript that starts before its text arrives, and drops the cues of a reply never spoken', async () => {
    const { env, engine, cues, metrics, sim } = setup(3);
    await engine.start();
    const t0 = env.time.now();
    void engine.sendText('Go on.');
    sim.state(t0 + 0.1, 'thinking');
    // A first call the platform abandoned (its retry is reply B): published, never spoken.
    sim.add(t0 + 0.2, () => {
      env.channel.push({ type: 'say', reply: 'A', offset: 0, text: 'Something else entirely.' });
      env.channel.push({
        type: 'cue',
        reply: 'A',
        index: 0,
        offset: 0,
        verb: 'show',
        args: ['sq'],
        edge: 'start',
        delay: 0,
        span: false,
      });
    });
    // The transcript of B starts before B's text reaches the page.
    sim.add(t0 + 0.5, () => env.room.setAgentState('speaking'));
    let stream: FakeTranscript | null = null;
    sim.add(t0 + 0.55, () => {
      stream = env.room.openTranscript();
      stream.write('Then we ');
    });
    sim.add(t0 + 0.7, () => {
      const { text, cues: cs } = stripCueScript('Then we {show tri}draw it.');
      env.channel.push({ type: 'say', reply: 'B', offset: 0, text });
      for (const c of cs) env.channel.push({ type: 'cue', reply: 'B', ...c });
      env.channel.push({ type: 'reply-end', reply: 'B', length: text.length });
    });
    sim.add(t0 + 0.8, () => stream?.write('draw it.'));
    sim.add(t0 + 1.2, () => stream?.close());
    sim.state(t0 + 1.3, 'listening');
    await sim.run();
    expect(cues.map((c) => [c.verb, c.args[0], c.status])).toEqual([
      ['show', 'sq', 'dropped'],
      ['show', 'tri', 'fired'],
    ]);
    expect(cues[1]?.at).toBeCloseTo(0.8, 3);
    expect(metrics[0]).toMatchObject({ turn: 1, cues: { fired: 1, dropped: 1 }, words: 4 });
  });
});
