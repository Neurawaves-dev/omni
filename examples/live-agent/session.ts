/**
 * A live session an agent drives with tools. Omni's engine runs in real
 * time on the wall clock: what the agent pushes with `speak` is split into
 * sentences, voiced with look-ahead, and every cue fires on its word. A
 * control server on 127.0.0.1 (bearer token) serves the agent's tools,
 * relayed by mcp.ts. A scripted viewer can interrupt: their recorded
 * question streams to the voice provider's realtime model as it plays, the
 * model's speech detection interrupts the engine, its turn detection decides
 * when the question has ended, and the agent's next tool result carries the
 * committed text (one file transcription when there is no realtime model).
 * Every step is logged with its session time, for the film's numbers.
 */
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AudioData } from '@omni/audio';
import { encodeWav, resampleChannel } from '@omni/audio';
import type { Composition } from '@omni/core';
import {
  BUILTIN_ACTIONS,
  type CueActions,
  type CueEvent,
  fakeAudioSink,
  liveScene,
  MOTION_ACTIONS,
  type OmniLiveEngine,
  omniEngine,
  pushModel,
  summarize,
  type TurnMetrics,
} from '@omni/live';
import { performanceClock } from '@omni/player';
import type { LiveTranscription, SpeechProvider } from '@omni/speech/core';

export type LogEvent = { t: number; kind: string } & Record<string, unknown>;

export type ViewerCue = {
  /** Session seconds after the first word is heard. */
  after: number;
  /** The viewer's recorded question (mono). */
  audio: AudioData;
  /** What was said, for the log only; the agent gets the transcription. */
  script: string;
};

export type SessionOptions = {
  base: Composition;
  theme: Record<string, string>;
  speech: SpeechProvider;
  voice?: string;
  speechModel?: string;
  lang?: string;
  viewer?: ViewerCue;
  /** Seconds of queued narration beyond which speak waits. Default 14. */
  maxAhead?: number;
  /** Characters of narration after which speak refuses (a spend guard). Default 9000. */
  maxChars?: number;
  /**
   * Transcribe the viewer with the provider's realtime model when it has one (`listen`): the question streams up
   * as it is spoken and the model decides when the turn ends. Default true; false, or a provider without it, uses
   * one file transcription after the question.
   */
  streamingAsr?: boolean;
  /** Names and jargon for the realtime model to recognize. */
  asrTerms?: string[];
  log?: (event: LogEvent) => void;
};

const CPS = 15;
/** The realtime session is opened this long before the viewer speaks: connecting takes about 1.3 s. */
const LISTEN_LEAD = 3;
/** 16 kHz s16le frames of 40 ms, as a microphone pipeline sends them. */
const FRAME_MS = 40;
const FRAME_BYTES = (16_000 * FRAME_MS * 2) / 1000;

/** Mono audio as 16 kHz 16-bit little-endian PCM. */
function pcm16(audio: AudioData): Uint8Array {
  const ch = resampleChannel(audio.channels[0] as Float32Array, audio.sampleRate, 16_000);
  const out = new Uint8Array(ch.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < ch.length; i++) {
    view.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round((ch[i] as number) * 32767))), true);
  }
  return out;
}

/** What a script will say aloud: the text without cues and directions. */
export const spokenPart = (script: string): string =>
  script
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export class LiveAgentSession {
  readonly actions: CueActions = { ...BUILTIN_ACTIONS, ...MOTION_ACTIONS };
  readonly scene;
  readonly engine: OmniLiveEngine;
  readonly events: LogEvent[] = [];
  readonly token = randomBytes(16).toString('hex');
  readonly #o: SessionOptions;
  readonly #model = pushModel('agent');
  #turn: Promise<TurnMetrics> | null = null;
  #pushed = 0;
  #pushedTotal = 0;
  #heard = '';
  #feedback: string[] = [];
  #firstWordAt: number | null = null;
  #viewer: { state: 'waiting' | 'speaking' | 'heard' | 'delivered'; heard?: string; said?: string; at?: number } = {
    state: 'waiting',
  };
  #viewerStart: number | null = null;
  #wakers = new Set<() => void>();
  readonly metrics: TurnMetrics[] = [];

  constructor(options: SessionOptions) {
    this.#o = options;
    this.scene = liveScene({ base: options.base, theme: options.theme, maxDuration: 900 });
    const time = { clock: performanceClock(), now: () => performance.now() / 1000 };
    this.engine = omniEngine({
      model: { provider: this.#model.provider, model: 'agent' },
      speech: options.speech,
      audio: fakeAudioSink(time as never, { lead: 0.05, sampleRate: 44_100 }),
      scene: this.scene,
      actions: this.actions,
      lang: options.lang ?? 'en',
      lookahead: 3,
      maxSentenceChars: 220,
      ...(options.voice === undefined ? {} : { voice: options.voice }),
      ...(options.speechModel === undefined ? {} : { speechModel: options.speechModel }),
    });
    this.engine.on('cue', (c) => this.#onCue(c));
    this.engine.on('error', ({ error }) => {
      this.log('error', { code: error.code, message: error.message.slice(0, 300) });
      if (error.code === 'OMNI_LIVE_CUE') this.#feedback.push(error.message.slice(0, 240));
    });
    this.engine.on('transcript', (e) => {
      if (e.role !== 'assistant') return;
      this.#heard = e.text;
      if (this.#firstWordAt === null && e.text !== '') {
        this.#firstWordAt = this.engine.time;
        this.log('first-word', {});
      }
    });
    this.engine.on('metrics', (m) => {
      this.metrics.push(m);
      this.log('turn-metrics', { metrics: m });
    });
  }

  get time(): number {
    return this.engine.time;
  }

  log(kind: string, data: Record<string, unknown> = {}): void {
    const event = { t: Number(this.engine.time.toFixed(3)), kind, ...data };
    this.events.push(event);
    this.#o.log?.(event);
  }

  #onCue(c: CueEvent): void {
    this.log('cue', {
      verb: c.verb,
      args: c.args.slice(0, 3),
      status: c.status,
      errorMs: Math.round(c.error * 1000),
      reason: c.reason,
    });
    if (c.status === 'dropped')
      this.#feedback.push(`{${c.verb} ${c.args.join(' ')}} was dropped: ${c.reason ?? 'invalid'}`);
  }

  #wake(): void {
    for (const w of this.#wakers) w();
    this.#wakers.clear();
  }

  #sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.#wakers.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.#wakers.add(done);
    });
  }

  /** Seconds of narration queued beyond what is playing now. */
  ahead(): number {
    const segs = this.engine.recording().segments;
    const now = this.engine.time;
    let end = now;
    let scheduledChars = 0;
    for (const s of segs) {
      if (s.turn !== this.#turnId) continue;
      end = Math.max(end, s.start + (s.audio.channels[0]?.length ?? 0) / s.audio.sampleRate);
      scheduledChars += (s.words ?? []).reduce((n, w) => n + w.text.length + 1, 0);
    }
    const unscheduled = Math.max(0, this.#pushed - scheduledChars);
    return Math.max(0, end - now) + unscheduled / CPS;
  }

  #turnId = 0;

  #status(extra: Record<string, unknown> = {}) {
    const feedback = this.#feedback.splice(0, 6);
    return {
      session_seconds: Math.round(this.engine.time),
      seconds_queued_ahead: Math.round(this.ahead() * 10) / 10,
      now_playing: this.#heard.split(/(?<=[.!?])\s+/).slice(-1)[0] ?? '',
      ...(feedback.length > 0
        ? { cue_problems: feedback, fix: 'Rewrite those visuals with valid verbs and arguments in your next speak.' }
        : {}),
      ...extra,
    };
  }

  /** The interruption the agent has not heard about yet, if the viewer has finished speaking. */
  async #viewerNews(): Promise<Record<string, unknown> | null> {
    while (this.#viewer.state === 'speaking') await this.#sleep(100);
    if (this.#viewer.state !== 'heard') return null;
    this.#viewer.state = 'delivered';
    this.log('viewer-delivered', {});
    return {
      interrupted: true,
      viewer_heard_until: this.#viewer.heard ?? '',
      viewer_said: this.#viewer.said ?? '',
      note: 'The viewer interrupted you. The script you just sent was not played. Answer them now in one or two sentences, with fresh visuals made for the answer, then continue the episode.',
    };
  }

  async speak(script: string): Promise<Record<string, unknown>> {
    const received = this.engine.time;
    this.log('speak', { chars: script.length, script });
    const news = await this.#viewerNews();
    if (news !== null) return this.#status(news);
    if (this.#pushedTotal + spokenPart(script).length > (this.#o.maxChars ?? 9000)) {
      return this.#status({
        refused: true,
        note: 'The narration budget is spent. Send the outro in one sentence, then reply done.',
      });
    }
    if (this.#turn === null) {
      this.#turnId++;
      this.#pushed = 0;
      const turn = this.engine.sendText('(narration)');
      this.#turn = turn;
      void turn.then(() => {
        if (this.#turn === turn) this.#turn = null;
      });
    }
    const text = /\s$/.test(script) ? script : `${script} `;
    this.#model.push(text);
    const spoken = spokenPart(text).length + 1;
    this.#pushed += spoken;
    this.#pushedTotal += spoken;
    this.#startViewerClock();
    // Back-pressure: keep the agent near the voice, so an interruption reaches it fresh.
    const max = this.#o.maxAhead ?? 14;
    while (this.ahead() > max && this.#viewer.state !== 'heard') await this.#sleep(250);
    const late = await this.#viewerNews();
    this.log('speak-return', {
      waited: Number((this.engine.time - received).toFixed(2)),
      ahead: Number(this.ahead().toFixed(1)),
    });
    return this.#status(late ?? {});
  }

  async listen(seconds = 8): Promise<Record<string, unknown>> {
    this.log('listen', { seconds });
    const turn = this.#turn;
    this.#model.end();
    if (turn !== null) await turn;
    const news = await this.#viewerNews();
    if (news !== null) return this.#status(news);
    const until = this.engine.time + Math.min(30, Math.max(1, seconds));
    while (this.engine.time < until && this.#viewer.state !== 'heard' && this.#viewer.state !== 'speaking') {
      await this.#sleep(200);
    }
    return this.#status((await this.#viewerNews()) ?? { viewer_said: '' });
  }

  look(): Record<string, unknown> {
    const s = summarize(this.scene, this.engine.time);
    return this.#status({ canvas: `${s.width}x${s.height}`, nodes: s.nodes });
  }

  /** Arm the scripted viewer once narration is heard. */
  #startViewerClock(): void {
    const v = this.#o.viewer;
    if (v === undefined || this.#viewerStart !== null) return;
    this.#viewerStart = -1;
    const arm = () => {
      if (this.#firstWordAt === null) {
        setTimeout(arm, 100);
        return;
      }
      const delay = Math.max(0, this.#firstWordAt + v.after - this.engine.time);
      setTimeout(() => this.#openListen(), Math.max(0, delay - LISTEN_LEAD) * 1000);
      setTimeout(() => void this.#viewerSpeaks(v), delay * 1000);
    };
    arm();
  }

  #live: LiveTranscription | null = null;

  /** Open the realtime transcription session ahead of the viewer, if the provider has a streaming model. */
  #openListen(): void {
    const speech = this.#o.speech;
    if (speech.listen === undefined || this.#o.streamingAsr === false || this.#live !== null) return;
    try {
      const live = speech.listen({
        sampleRate: 16_000,
        terms: this.#o.asrTerms ?? [],
        ...(this.#heard === '' ? {} : { history: [{ role: 'assistant' as const, text: this.#heard.slice(-2000) }] }),
      });
      this.#live = live;
      const t0 = this.engine.time;
      live.started.then(
        () => {
          this.log('asr-open', { seconds: Number((this.engine.time - t0).toFixed(3)) });
          live.agentSpeaking?.(true);
        },
        (error: Error) => this.log('asr-failed', { stage: 'open', message: error.message.slice(0, 200) }),
      );
    } catch (error) {
      this.log('asr-failed', { stage: 'open', message: (error as Error).message.slice(0, 200) });
    }
  }

  /** Cut the agent off, as voice detection would. */
  #interrupt(by: string): { heard: string } | null {
    const info = this.engine.interrupt();
    this.#model.end();
    this.#turn = null;
    this.log('interrupt', { heard: info?.heard.slice(-120) ?? '', silentAt: info?.silentAt ?? null, by });
    return info;
  }

  async #viewerSpeaks(v: ViewerCue): Promise<void> {
    const start = this.engine.time;
    this.#viewerStart = start;
    this.#viewer = { state: 'speaking', at: start };
    this.log('viewer-start', { script: v.script });
    const duration = (v.audio.channels[0]?.length ?? 0) / v.audio.sampleRate;
    const audioEnd = start + duration;
    setTimeout(
      () => this.log('viewer-end', { spokenUntil: Number(audioEnd.toFixed(3)) }),
      Math.max(0, (audioEnd - this.engine.time) * 1000),
    );
    const live = this.#live;
    const streamed = live === null ? null : await this.#viewerStreamed(v, live, audioEnd);
    let info = streamed?.info ?? null;
    let said = streamed?.said ?? null;
    if (streamed === null) {
      // Voice detection reports speech about 0.3 s after it starts.
      await new Promise((r) => setTimeout(r, 300));
      info = this.#interrupt('vad');
    }
    if (said === null) {
      // End of speech is reported after a short silence.
      await new Promise((r) => setTimeout(r, Math.max(0, (audioEnd + 0.35 - this.engine.time) * 1000)));
      said = await this.#transcribeFile(v, audioEnd);
    }
    this.#viewer = { state: 'heard', heard: info?.heard ?? this.#heard, said, at: start };
    this.#wake();
  }

  /**
   * The question streams up in 40 ms frames as it is spoken, then silence, as from a microphone. The model's
   * speech_start interrupts the agent, its drafts are logged, and its committed turn is what the agent hears.
   * Null `said` when the stream failed: the caller falls back to a file transcription.
   */
  async #viewerStreamed(
    v: ViewerCue,
    live: LiveTranscription,
    audioEnd: number,
  ): Promise<{ info: { heard: string } | null; said: string | null }> {
    const pcm = pcm16(v.audio);
    const silence = new Uint8Array(FRAME_BYTES);
    const t0 = performance.now();
    let sent = 0;
    const pump = () => {
      const due = Math.floor((performance.now() - t0) / FRAME_MS);
      for (; sent < due; sent++) {
        const at = sent * FRAME_BYTES;
        live.send(at < pcm.length ? pcm.subarray(at, Math.min(pcm.length, at + FRAME_BYTES)) : silence);
      }
    };
    pump();
    const pumping = setInterval(pump, FRAME_MS / 2);
    let info: { heard: string } | null = null;
    let interrupted = false;
    const interrupt = (by: string) => {
      if (interrupted) return;
      interrupted = true;
      info = this.#interrupt(by);
      live.agentSpeaking?.(false);
    };
    let lastDraft = '';
    const off = live.on((e) => {
      if (e.type === 'speech_start') interrupt('speech_start');
      else if (e.type === 'draft' && e.text !== lastDraft) {
        lastDraft = e.text;
        this.log('asr-draft', { text: e.text });
      } else if (e.type === 'eager_end_of_turn') this.log('asr-eager', { text: e.text });
    });
    // If the model is slow to report speech, a local detector would have cut in by now.
    const late = setTimeout(() => interrupt('vad'), 1500);
    // Safety nets: commit 2.5 s after the question if the model has not, and give up 6 s after it.
    const finalize = setTimeout(() => live.finalize(), Math.max(0, (audioEnd + 2.5 - this.engine.time) * 1000));
    const deadline = audioEnd + 6;
    const parts: string[] = [];
    let reason = '';
    let said: string | null = null;
    try {
      // A turn committed while the question is still playing is only its first part: keep listening.
      while (said === null) {
        const left = Math.max(0, deadline - this.engine.time) * 1000;
        const turn = await Promise.race([live.nextTurn(), new Promise<null>((r) => setTimeout(() => r(null), left))]);
        if (turn === null) throw new Error(`no committed turn within ${(deadline - audioEnd).toFixed(0)} s`);
        if (turn.text !== '') parts.push(turn.text);
        reason = turn.reason;
        if (this.engine.time >= audioEnd) said = parts.join(' ');
      }
      this.log('asr', {
        text: said,
        seconds: Number((this.engine.time - audioEnd).toFixed(3)),
        mode: 'stream',
        reason,
      });
      if (said === '') said = v.script;
    } catch (error) {
      this.log('asr-failed', { stage: 'stream', message: (error as Error).message.slice(0, 200) });
    } finally {
      clearInterval(pumping);
      for (const t of [late, finalize]) clearTimeout(t);
      off();
      this.#live = null;
      void live.close().then(
        (c) => this.log('asr-closed', { seconds: c.seconds }),
        () => undefined,
      );
    }
    interrupt('vad');
    return { info, said };
  }

  /**
   * One file transcription of the whole question, at 16 kHz as a microphone pipeline sends it. `seconds` in the
   * log counts from the end of the question, as in the streamed path; `call` is the request alone.
   */
  async #transcribeFile(v: ViewerCue, audioEnd: number): Promise<string> {
    const transcribe = this.#o.speech.transcribe;
    if (transcribe === undefined) return v.script;
    const t0 = this.engine.time;
    try {
      const result = await transcribe.call(this.#o.speech, {
        audio: encodeWav(
          {
            sampleRate: 16_000,
            channels: [resampleChannel(v.audio.channels[0] as Float32Array, v.audio.sampleRate, 16_000)],
          },
          { format: 's16' },
        ),
        mime: 'audio/wav',
        lang: this.#o.lang ?? 'en',
      });
      const said = result.text.trim() === '' ? v.script : result.text.trim();
      this.log('asr', {
        text: said,
        seconds: Number((this.engine.time - audioEnd).toFixed(3)),
        call: Number((this.engine.time - t0).toFixed(3)),
        mode: 'file',
      });
      return said;
    } catch (error) {
      this.log('asr-failed', { message: (error as Error).message.slice(0, 200), fallback: v.script });
      return v.script;
    }
  }

  get viewerStart(): number | null {
    return this.#viewerStart !== null && this.#viewerStart >= 0 ? this.#viewerStart : null;
  }

  /** Finish: end the stream and wait for the last words to play. */
  async finish(): Promise<void> {
    const turn = this.#turn;
    this.#model.end();
    if (turn !== null) await turn;
    const live = this.#live;
    this.#live = null;
    if (live !== null) await live.close().catch(() => undefined);
    this.log('finished', {});
  }

  /** The control server the MCP relay calls. */
  async serve(): Promise<{ url: string; close(): Promise<void> }> {
    const server = createServer(async (req, res) => {
      const reply = (status: number, value: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(value));
      };
      if (req.headers.authorization !== `Bearer ${this.token}` || req.method !== 'POST')
        return reply(401, { error: 'unauthorized' });
      let raw = '';
      for await (const chunk of req) raw += chunk;
      let body: Record<string, unknown> = {};
      try {
        body = raw === '' ? {} : (JSON.parse(raw) as Record<string, unknown>);
      } catch {
        return reply(400, { error: 'bad json' });
      }
      try {
        const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
        if (path === '/speak') return reply(200, await this.speak(String(body.script ?? '')));
        if (path === '/listen') return reply(200, await this.listen(Number(body.seconds ?? 8)));
        if (path === '/look') return reply(200, this.look());
        return reply(404, { error: 'unknown tool' });
      } catch (error) {
        this.log('tool-error', { message: (error as Error).message });
        return reply(500, { error: (error as Error).message });
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    return {
      url: `http://127.0.0.1:${port}`,
      // The relay keeps its connection alive, so close it too, or close() would wait for it.
      close: () =>
        new Promise((r) => {
          server.close(() => r());
          server.closeAllConnections();
        }),
    };
  }
}
