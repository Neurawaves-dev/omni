/**
 * The hosted agent engine (R15.7 to R15.9, design 15b). A hosted
 * voice-agent platform runs the call (speech recognition, turn-taking,
 * barge-in, speech, tool execution); Omni supplies the model through its own
 * chat-completions endpoint, which cuts the cues out of the model's text and
 * publishes them, with their character offsets in the spoken text, to the
 * session channel. This engine joins the platform's LiveKit room, reads the
 * agent's playback-paced transcript (`lk.transcription` text streams),
 * aligns it to the endpoint's spoken text, and fires each cue when the
 * transcript reaches its word. Cues past an interruption are cancelled.
 * Client tools (scene_state, snapshot, goto_step, reset_board) run here and
 * answer on the `client-event` topic under 64 KB.
 *
 * It implements LiveEngine, so pages, metrics and recording do not change.
 * Times are session seconds on the clock you pass. No vendor SDK: only the
 * generic LiveKit client (`@omni/live/livekit`) and the protocol in
 * protocol.ts.
 */
import type { AssetRef, Json } from '@omni/core';
import type { Clock } from '@omni/player';
import { isNear, normalizeToken } from '@omni/speech/core';
import { Emitter } from '../engine/emitter.ts';
import { cueStats } from '../engine/metrics.ts';
import type { Recording } from '../engine/omni-engine.ts';
import { type AssetLoader, loadedInfo } from '../engine/sink.ts';
import type { CueEvent, InterruptInfo, LiveEngine, LiveEvents, LiveListener, LiveState, TurnMetrics } from '../engine/types.ts';
import { liveError } from '../errors.ts';
import { BUILTIN_ACTIONS, type CueActions } from '../scene/actions.ts';
import type { LiveScene } from '../scene/live-scene.ts';
import { type SceneSummary, summarize } from '../scene/summary.ts';
import { realTimers, type Timers } from '../time.ts';
import { cueTarget, wordsOf } from './align.ts';
import { type AgentEvent, type ClientEvent, encodeMessage, type HostedProtocol, hostedProtocol } from './protocol.ts';
import { type HostedCue, HostedTurn, Reply, type Segment } from './reply.ts';
import type { HostedRoom, RoomAudioTrack, RoomParticipant, RoomTextReader } from './room.ts';
import type { StrippedCue } from './strip.ts';
import { type ClientTool, type ClientToolContext, fitToolMessage } from './tools.ts';

/** Where to join the call: what the studio's session creation returned. */
export type HostedConnection = { url: string; token: string; expiresAt?: number | string };

/** An event from the session channel (the studio's live-session WebSocket). */
export type HostedChannelEvent = { type: string; [field: string]: unknown };

/** The session channel: cue events in, scene summaries and snapshots out. */
export type HostedChannel = {
  on(listener: (event: HostedChannelEvent) => void): () => void;
  send(message: Record<string, unknown>): void;
};

export type Snapshot = { mime: string; data: string; width?: number; height?: number };

export type HostedEngineOptions = {
  /** The LiveKit room: `livekitRoom()` from `@omni/live/livekit`, or `fakeRoom()` in tests. */
  room: HostedRoom;
  connection: HostedConnection;
  channel: HostedChannel;
  scene: LiveScene;
  /** Session time source, in seconds (an AudioContext's clock, or performance.now() / 1000). */
  clock: Clock;
  timers?: Timers;
  /** Cue verbs, merged over the built-ins. */
  actions?: CueActions;
  /** Client tools, merged over the built-ins. */
  tools?: Record<string, ClientTool>;
  /** Captures the canvas or the camera for the `snapshot` tool: base64 image data. */
  snapshot?: (source: 'canvas' | 'camera') => Promise<Snapshot>;
  /** Runs the `goto_step` tool: change the board to a step of the lesson plan. */
  gotoStep?: (step: string | number, ctx: ClientToolContext) => Json | Promise<Json>;
  loadAsset?: AssetLoader;
  /** BCP-47 tag of the lesson, for alignment. Default "en". */
  lang?: string;
  /** Seconds per character before the transcript's pace is measured. Default 0.068. */
  charSeconds?: number;
  /** Seconds a fired cue waits for its asset before it is dropped. Default 10. */
  holdTimeout?: number;
  /** Publish the microphone. Default true. */
  microphone?: boolean;
  /** Plays the agent's audio track; returns a cleanup. Default: attach() into the page, hidden. */
  attachAudio?: (track: RoomAudioTrack) => (() => void) | undefined;
  /** Protocol fields or codecs that differ from the default (docs/contracts/hosted-engine.md). */
  protocol?: Partial<HostedProtocol>;
  /** Largest client-event message. Default 65,536 bytes. */
  maxMessageBytes?: number;
};

export type HostedLiveEngine = LiveEngine & { recording(): Recording };

const EPS = 0.0005;
const MAX_SUMMARY_CHARS = 60_000;
const SENTENCE_END = /[.!?\u2026\u061F\u06D4\u3002\uFF01\uFF1F]["'\u2019\u201D\u00BB)\]]*$/u;

class HostedEngine implements HostedLiveEngine {
  readonly kind = 'hosted';
  readonly #o: HostedEngineOptions;
  readonly #protocol: HostedProtocol;
  readonly #actions: CueActions;
  readonly #tools: Record<string, ClientTool>;
  readonly #timers: Timers;
  readonly #emitter = new Emitter<LiveEvents>();
  readonly #replies = new Map<string, Reply>();
  readonly #segments = new Map<string, Segment>();
  readonly #assets = new Map<string, { state: 'loading' | 'ready' | 'failed'; ref: AssetRef }>();
  readonly #assetWaiters = new Map<string, (() => void)[]>();
  readonly #abort = new AbortController();
  readonly #off: (() => void)[] = [];
  #state: LiveState = 'idle';
  #agentState: LiveState | null = null;
  #stateSeen = false;
  #userSpeaking = false;
  #started = false;
  #disposed = false;
  #sessionStart = 0;
  #turnCount = 0;
  #turn: HostedTurn | null = null;
  #spentUsd = 0;
  #snapshots = 0;
  #summaryQueued = false;

  constructor(options: HostedEngineOptions) {
    if (options.room === undefined) throw liveError('OMNI_LIVE_BAD_OPTIONS', 'hostedEngine needs `room`.');
    if (typeof options.connection?.url !== 'string' || typeof options.connection.token !== 'string') {
      throw liveError('OMNI_LIVE_BAD_OPTIONS', 'hostedEngine needs `connection: { url, token }` from session creation.');
    }
    if (options.channel === undefined) throw liveError('OMNI_LIVE_BAD_OPTIONS', 'hostedEngine needs `channel`.');
    if (options.scene === undefined) throw liveError('OMNI_LIVE_BAD_OPTIONS', 'hostedEngine needs `scene`.');
    if (options.clock === undefined) throw liveError('OMNI_LIVE_BAD_OPTIONS', 'hostedEngine needs `clock`.');
    this.#o = options;
    this.#protocol = hostedProtocol(options.protocol);
    this.#actions = { ...BUILTIN_ACTIONS, ...(options.actions ?? {}) };
    this.#timers = options.timers ?? realTimers;
    this.#tools = { ...this.#builtinTools(), ...(options.tools ?? {}) };
  }

  get state(): LiveState {
    return this.#state;
  }

  get time(): number {
    return this.#o.clock.now() - this.#sessionStart;
  }

  on<K extends keyof LiveEvents>(event: K, listener: LiveListener<K>): () => void {
    return this.#emitter.on(event, listener);
  }

  async start(): Promise<void> {
    this.#alive();
    if (this.#started) return;
    this.#started = true;
    this.#sessionStart = this.#o.clock.now();
    const { room } = this.#o;
    const p = this.#protocol;
    this.#off.push(this.#o.channel.on((event) => this.#onChannel(event)));
    const onData = (payload: Uint8Array, _participant?: RoomParticipant, _kind?: unknown, topic?: string) =>
      this.#onData(payload, topic);
    const onAttributes = (changed: Record<string, string>, participant: RoomParticipant) => {
      const value = changed[p.stateAttribute];
      if (value !== undefined && participant.identity !== room.localParticipant.identity) this.#onAgentState(value);
    };
    const detach: (() => void)[] = [];
    const onTrack = (track: RoomAudioTrack) => {
      if (track.kind !== 'audio') return;
      const cleanup = (this.#o.attachAudio ?? defaultAttach)(track);
      if (cleanup !== undefined) detach.push(cleanup);
    };
    const onDisconnected = () => {
      if (this.#disposed) return;
      this.#error('OMNI_LIVE_HOSTED', 'The call ended.');
      if (this.#turn !== null && !this.#turn.ended) this.#finishTurn(this.#turn);
    };
    room.on('dataReceived', onData);
    room.on('participantAttributesChanged', onAttributes);
    room.on('trackSubscribed', onTrack);
    room.on('disconnected', onDisconnected);
    room.registerTextStreamHandler(p.transcriptionTopic, (reader, participant) => {
      void this.#onTranscript(reader, participant.identity);
    });
    this.#off.push(
      () => room.off('dataReceived', onData as never),
      () => room.off('participantAttributesChanged', onAttributes as never),
      () => room.off('trackSubscribed', onTrack as never),
      () => room.off('disconnected', onDisconnected as never),
      () => room.unregisterTextStreamHandler(p.transcriptionTopic),
      () => {
        for (const d of detach.splice(0)) d();
      },
    );
    try {
      await room.connect(this.#o.connection.url, this.#o.connection.token);
    } catch (cause) {
      throw liveError('OMNI_LIVE_HOSTED', 'Joining the call failed.', { cause });
    }
    for (const participant of room.remoteParticipants.values()) {
      const value = participant.attributes[p.stateAttribute];
      if (value !== undefined) this.#onAgentState(value);
    }
    await room.startAudio().catch(() => undefined);
    if (this.#o.microphone !== false) {
      try {
        await room.localParticipant.setMicrophoneEnabled(true);
      } catch (cause) {
        this.#error('OMNI_LIVE_HOSTED', 'The microphone could not be published; typed input still works.', cause);
      }
    }
    this.#sendSummary();
  }

  sendText(text: string): Promise<TurnMetrics> {
    this.#alive();
    if (!this.#started) throw liveError('OMNI_LIVE_NOT_STARTED', 'Call start() before sendText().');
    const current = this.#turn;
    if (current !== null && !current.ended && current.replies.some((r) => r.status === 'speaking' || r.status === 'short'))
      this.interrupt();
    void this.#send({ kind: 'user_text', text });
    return this.#beginTurn(text, this.time).done;
  }

  interrupt(): InterruptInfo | null {
    this.#alive();
    if (!this.#started) throw liveError('OMNI_LIVE_NOT_STARTED', 'Call start() before interrupt().');
    const turn = this.#turn;
    if (turn === null || turn.ended) return null;
    void this.#send({ kind: 'interrupt' });
    return this.#interruptTurn(turn);
  }

  recording(): Recording {
    return { scene: this.#o.scene, segments: [], duration: Math.max(0, this.time) };
  }

  async dispose(): Promise<void> {
    if (this.#disposed) return;
    if (this.#started && this.#turn !== null && !this.#turn.ended) this.#finishTurn(this.#turn);
    this.#disposed = true;
    this.#abort.abort();
    for (const reply of this.#replies.values()) for (const cue of reply.cues) this.#clearTimer(cue);
    for (const off of this.#off.splice(0)) off();
    await this.#o.room.disconnect().catch(() => undefined);
    this.#setState('disposed');
    this.#emitter.clear();
  }

  // --- Turns ---------------------------------------------------------------

  #beginTurn(text: string, inputAt: number): HostedTurn {
    const current = this.#turn;
    // A reply that arrived before the viewer's words were known belongs to those words.
    if (current !== null && !current.ended && current.text === '' && current.replies.every((r) => r.status === 'waiting')) {
      current.text = text;
      current.inputAt = Math.min(current.inputAt, inputAt);
      this.#emitter.emit('transcript', { turn: current.id, role: 'user', text, final: true });
      return current;
    }
    if (current !== null && !current.ended) {
      if (current.replies.some((r) => !r.done && r.status !== 'waiting')) this.#interruptTurn(current);
      else this.#finishTurn(current);
    }
    const turn = new HostedTurn(++this.#turnCount, text, inputAt, this.#spentUsd);
    this.#turn = turn;
    if (text !== '') this.#emitter.emit('transcript', { turn: turn.id, role: 'user', text, final: true });
    if (!this.#userSpeaking) this.#setState('thinking');
    return turn;
  }

  /** The turn new replies join: the current one, or a new one when the agent speaks first. */
  #currentTurn(): HostedTurn {
    const turn = this.#turn;
    if (turn !== null && !turn.ended) return turn;
    return this.#beginTurn('', this.time);
  }

  #checkTurn(turn: HostedTurn): void {
    if (turn.ended) return;
    const open = [...this.#segments.values()].some((s) => s.open && s.reply?.turn === turn);
    if (open) return;
    if (this.#stateSeen) {
      if (!(this.#agentState === 'idle' && turn.active)) return;
    } else if (!(turn.replies.length > 0 && turn.replies.every((r) => r.done))) return;
    // The agent went quiet with a reply cut short: the platform stopped it.
    if (turn.replies.some((r) => r.status === 'short')) this.#interruptTurn(turn);
    else this.#finishTurn(turn);
  }

  #finishTurn(turn: HostedTurn): void {
    if (turn.ended) return;
    for (const r of turn.replies) {
      if (r.status === 'waiting') this.#supersede(r);
      for (const cue of r.cues) if (cue.status !== 'done') this.#drop(cue, 'its word was not reached');
    }
    this.#endTurn(turn);
    if (this.#turn === turn && !this.#userSpeaking) this.#setState('idle');
  }

  #interruptTurn(turn: HostedTurn): InterruptInfo | null {
    if (turn.ended) return null;
    const at = this.time;
    let interruptedAt = -1;
    for (const r of turn.replies) {
      if (r.status === 'speaking' || r.status === 'short') {
        interruptedAt = turn.firstWord(r) + r.align.reached;
        r.status = 'interrupted';
      } else if (r.status === 'waiting') r.status = 'superseded';
      for (const cue of r.cues) if (cue.status !== 'done') this.#cancel(cue, at);
    }
    turn.interrupted = true;
    turn.interruptedAt = interruptedAt;
    const heard = turn.heardText();
    const info: InterruptInfo = { turn: turn.id, interruptedAt, heard, at, silentAt: at };
    this.#emitter.emit('interrupt', info);
    this.#endTurn(turn);
    this.#setState(this.#userSpeaking ? 'listening' : 'idle');
    return info;
  }

  #endTurn(turn: HostedTurn): void {
    turn.ended = true;
    this.#emitter.emit('transcript', { turn: turn.id, role: 'assistant', text: turn.heardText(), final: true });
    const metrics = this.#metrics(turn);
    this.#emitter.emit('metrics', metrics);
    this.#sendSummary();
    turn.resolve(metrics);
  }

  #metrics(turn: HostedTurn): TurnMetrics {
    const heard = wordsOf(turn.heardText());
    return {
      turn: turn.id,
      engine: this.kind,
      firstAudio: turn.firstAudio,
      firstText: turn.firstText,
      sentences: heard.filter((w) => SENTENCE_END.test(w.text)).length,
      words: heard.length,
      cues: cueStats(turn.errors, turn.dropped, turn.cancelled),
      underruns: 0,
      holds: 0,
      waited: 0,
      held: 0,
      speechRequests: 0,
      maxLookahead: 0,
      interrupted: turn.interrupted,
      interruptedAt: turn.interruptedAt,
      modelUsd: Math.max(0, Math.round((this.#spentUsd - turn.startUsd) * 1e6) / 1e6),
    };
  }

  // --- The session channel: spoken text and cues from the endpoint ---------

  #onChannel(event: HostedChannelEvent): void {
    if (this.#disposed || !this.#started) return;
    try {
      switch (event.type) {
        case 'say':
          return this.#onSay(String(event.reply), Number(event.offset), String(event.text ?? ''));
        case 'cue':
          return this.#onCue(String(event.reply), event as unknown as StrippedCue);
        case 'reply-end':
          return this.#onReplyEnd(String(event.reply));
        case 'blocked':
          this.#error(
            'OMNI_LIVE_SPEECH',
            'The content guard cut a sentence of the reply before the platform could speak it.',
            undefined,
            {
              categories: event.categories ?? [],
            },
          );
          return;
        case 'budget':
          if (typeof event.spentUsd === 'number') this.#spentUsd = event.spentUsd;
          return;
        case 'ended':
          this.#error('OMNI_LIVE_HOSTED', 'The live session ended.');
          return;
        default:
          return;
      }
    } catch (cause) {
      this.#error('OMNI_LIVE_HOSTED', `A "${event.type}" event from the session channel could not be read.`, cause);
    }
  }

  #reply(id: string): Reply {
    let reply = this.#replies.get(id);
    if (reply === undefined) {
      const turn = this.#currentTurn();
      reply = new Reply(id, turn, {
        ...(this.#o.lang === undefined ? {} : { lang: this.#o.lang }),
        ...(this.#o.charSeconds === undefined ? {} : { charSeconds: this.#o.charSeconds }),
      });
      this.#replies.set(id, reply);
      turn.replies.push(reply);
      turn.active = true;
    }
    return reply;
  }

  #onSay(id: string, offset: number, text: string): void {
    const reply = this.#reply(id);
    if (reply.done) return;
    const turn = reply.turn;
    turn.firstText ??= this.time - turn.inputAt;
    const from = Number.isFinite(offset) ? offset : reply.text.length;
    // Events arrive in order; a repeat (after a reconnect) only adds what is new.
    if (from + text.length <= reply.text.length) return;
    reply.text += text.slice(Math.max(0, reply.text.length - from));
    reply.align.setSpoken(reply.text);
    this.#bindWaitingSegments(reply);
    this.#evaluate(reply);
  }

  #onCue(id: string, cue: StrippedCue): void {
    const reply = this.#reply(id);
    if (reply.done || reply.cues.some((c) => c.index === cue.index)) return;
    const entry: HostedCue = {
      index: Number(cue.index),
      offset: Number(cue.offset),
      verb: String(cue.verb),
      args: Array.isArray(cue.args) ? cue.args.map(String) : [],
      edge: cue.edge === 'end' ? 'end' : 'start',
      delay: Number.isFinite(Number(cue.delay)) ? Number(cue.delay) : 0,
      span: cue.span === true,
      reply,
      status: 'pending',
      timer: null,
      time: null,
    };
    reply.cues.push(entry);
    reply.cues.sort((a, b) => a.offset - b.offset || a.index - b.index);
    this.#prepare(entry);
    this.#evaluate(reply);
  }

  #onReplyEnd(id: string): void {
    const reply = this.#reply(id);
    reply.complete = true;
    if (reply.status === 'short' && reply.align.reached >= reply.align.spokenWords.length - 1) this.#heard(reply);
    else this.#evaluate(reply);
  }

  // --- Transcripts ----------------------------------------------------------

  async #onTranscript(reader: RoomTextReader, identity: string): Promise<void> {
    const p = this.#protocol;
    const attributes = reader.info.attributes ?? {};
    const final = attributes[p.finalAttribute] !== 'false';
    if (identity === this.#o.room.localParticipant.identity) return this.#onUserTranscript(reader, final);
    const id = attributes[p.segmentAttribute] ?? reader.info.id;
    let seg = this.#segments.get(id);
    if (seg === undefined) {
      seg = { id, reply: null, buffered: [], open: true, text: '', stream: '' };
      this.#segments.set(id, seg);
    }
    seg.open = true;
    seg.stream = '';
    try {
      for await (const delta of reader) {
        if (this.#disposed) return;
        this.#onHeard(seg, delta);
      }
    } catch (cause) {
      this.#error('OMNI_LIVE_HOSTED', 'A transcript stream broke off.', cause);
    }
    if (this.#disposed) return;
    seg.open = false;
    this.#onSegmentClosed(seg);
  }

  async #onUserTranscript(reader: RoomTextReader, final: boolean): Promise<void> {
    this.#userSpeaking = true;
    this.#setState('listening');
    const speaking = this.#turn;
    if (speaking !== null && !speaking.ended) for (const r of [...speaking.replies]) this.#maybeInterrupted(r);
    let text = '';
    const turnId = this.#turnCount + 1;
    try {
      for await (const delta of reader) {
        if (this.#disposed) return;
        text += delta;
        this.#emitter.emit('transcript', { turn: turnId, role: 'user', text: text.trim(), final: false });
      }
    } catch (cause) {
      this.#error('OMNI_LIVE_HOSTED', 'A transcript stream broke off.', cause);
    }
    if (this.#disposed || !final) return;
    this.#userSpeaking = false;
    const said = text.trim();
    const current = this.#turn;
    if (said === '') {
      this.#setState(this.#agentState ?? 'idle');
      return;
    }
    // Typed text that the platform echoes as a transcript is the same turn.
    if (current !== null && !current.ended && current.text === said) return;
    this.#beginTurn(said, this.time);
  }

  #onHeard(seg: Segment, delta: string): void {
    const at = this.time;
    seg.stream += delta;
    if (seg.stream.length <= seg.text.length) return;
    const fresh = seg.stream.slice(seg.text.length);
    seg.text = seg.stream;
    if (seg.reply === null) {
      seg.buffered.push({ delta: fresh, at });
      const reply = this.#bind(seg);
      if (reply === null) return;
      this.#attach(seg, reply);
      return;
    }
    this.#hear(seg.reply, fresh, at);
  }

  /** Feed heard text to a reply and fire what it reached. */
  #hear(reply: Reply, delta: string, at: number): void {
    if (reply.done) return;
    const turn = reply.turn;
    reply.align.hear(delta, at);
    reply.status = 'speaking';
    turn.active = true;
    turn.firstAudio ??= at - turn.inputAt;
    this.#emitter.emit('transcript', { turn: turn.id, role: 'assistant', text: turn.heardText(), final: false });
    this.#evaluate(reply);
  }

  /** Bind a segment to the reply it speaks: the first open reply of the turn whose next words match. */
  #bind(seg: Segment): Reply | null {
    const turn = this.#turn;
    if (turn === null || turn.ended) return null;
    const candidates = turn.replies.filter(
      (r) => (r.status === 'waiting' || r.status === 'short') && r.text !== '' && r.segments.size === 0,
    );
    if (candidates.length === 0) return null;
    const heard = wordsOf(seg.buffered.map((b) => b.delta).join(''));
    const first = heard[0]?.text;
    if (first === undefined) return null;
    const matches = (r: Reply): boolean => {
      const from = r.status === 'short' ? r.align.reached + 1 : 0;
      const next = r.align.spokenWords.slice(from, from + 3);
      return next.some((w) => sameWord(w.text, first, this.#o.lang));
    };
    const chosen = candidates.find(matches) ?? (candidates[0] as Reply);
    for (const r of candidates) {
      if (r === chosen) break;
      if (r.status === 'waiting') this.#supersede(r);
      else this.#cut(r);
    }
    return chosen;
  }

  /** A reply cut short whose turn goes on (the next segment speaks a later reply). */
  #cut(reply: Reply): void {
    reply.status = 'interrupted';
    const at = this.time;
    for (const cue of reply.cues) if (cue.status !== 'done') this.#cancel(cue, at);
  }

  #attach(seg: Segment, reply: Reply): void {
    seg.reply = reply;
    reply.segments.add(seg.id);
    const buffered = seg.buffered.splice(0);
    for (const b of buffered) this.#hear(reply, b.delta, b.at);
    if (!seg.open) this.#onSegmentClosed(seg);
  }

  /** A reply's text arrived after its transcript started: bind the waiting segments now. */
  #bindWaitingSegments(reply: Reply): void {
    for (const seg of this.#segments.values()) {
      if (seg.reply !== null || seg.buffered.length === 0) continue;
      const chosen = this.#bind(seg);
      if (chosen === reply) this.#attach(seg, reply);
    }
  }

  #onSegmentClosed(seg: Segment): void {
    const reply = seg.reply;
    if (reply === null) return;
    reply.segments.delete(seg.id);
    if (reply.done) return;
    this.#evaluate(reply);
    if (reply.complete && reply.align.reached >= reply.align.spokenWords.length - 1) this.#heard(reply);
    else {
      reply.status = 'short';
      this.#maybeInterrupted(reply);
    }
  }

  #heard(reply: Reply): void {
    reply.status = 'heard';
    this.#evaluate(reply);
    this.#checkTurn(reply.turn);
  }

  /** A reply that stopped short is interrupted once the agent stops speaking or the viewer speaks. */
  #maybeInterrupted(reply: Reply): void {
    if (reply.status !== 'short' || reply.segments.size > 0 || reply.turn.ended) return;
    if (this.#userSpeaking || (this.#stateSeen && this.#agentState !== 'speaking')) this.#interruptTurn(reply.turn);
  }

  #onAgentState(value: string): void {
    const state = this.#protocol.agentState(value);
    if (state === null) return;
    this.#stateSeen = true;
    this.#agentState = state;
    const turn = this.#turn;
    if (turn !== null && !turn.ended && state !== 'idle') turn.active = true;
    if (!this.#userSpeaking) this.#setState(state);
    if (turn !== null && !turn.ended) {
      for (const r of [...turn.replies]) this.#maybeInterrupted(r);
      this.#checkTurn(turn);
    }
  }

  // --- Cues -----------------------------------------------------------------

  /** Fire, schedule or wait for each pending cue of a reply, from what the transcript reached. */
  #evaluate(reply: Reply): void {
    if (reply.done && reply.status !== 'heard') return;
    const a = reply.align;
    const words = a.spokenWords;
    const now = this.time;
    for (const cue of reply.cues) {
      if (cue.status !== 'pending' && cue.status !== 'scheduled') continue;
      const target = cueTarget(words, cue.offset, cue.edge);
      let base: number | null = null;
      if (target < 0) {
        if (cue.edge === 'end') base = a.firstHeard;
        else if (reply.status === 'heard') base = now;
      } else if (target <= a.reached) base = cue.edge === 'start' ? a.start(target) : a.end(target);
      else if (reply.status === 'heard') base = now;
      if (base === null) continue;
      const due = base + cue.delay;
      cue.time = due;
      if (due <= now + EPS) this.#fire(cue);
      else this.#schedule(cue, due);
    }
  }

  #schedule(cue: HostedCue, due: number): void {
    this.#clearTimer(cue);
    cue.status = 'scheduled';
    const delay = Math.max(1, (due - this.time) * 1000);
    cue.timer = this.#timers.setTimeout(() => {
      cue.timer = null;
      if (cue.status === 'scheduled' && (!cue.reply.done || cue.reply.status === 'heard')) this.#fire(cue);
    }, delay);
  }

  #clearTimer(cue: HostedCue): void {
    if (cue.timer !== null) {
      this.#timers.clearTimeout(cue.timer);
      cue.timer = null;
    }
  }

  #prepare(cue: HostedCue): void {
    const action = this.#actions[cue.verb];
    for (const { id, asset } of action?.assets?.(cue.args) ?? []) {
      if (this.#assets.has(id)) continue;
      const load = this.#o.loadAsset;
      if (load === undefined) {
        this.#assets.set(id, { state: 'ready', ref: asset });
        continue;
      }
      this.#assets.set(id, { state: 'loading', ref: asset });
      load(asset, id, this.#abort.signal).then(
        (info) => this.#assetDone(id, { state: 'ready', ref: { ...asset, ...loadedInfo(info) } }),
        (cause: unknown) => {
          this.#assetDone(id, { state: 'failed', ref: asset });
          this.#error('OMNI_LIVE_ASSET', `Asset "${id}" (${asset.src}) failed to load; its cue is dropped.`, cause, {
            id,
            src: asset.src,
          });
        },
      );
    }
  }

  #assetDone(id: string, entry: { state: 'ready' | 'failed'; ref: AssetRef }): void {
    this.#assets.set(id, entry);
    for (const wake of this.#assetWaiters.get(id)?.splice(0) ?? []) wake();
  }

  #wordOf(cue: HostedCue): number {
    const target = cueTarget(cue.reply.align.spokenWords, cue.offset, cue.edge);
    return target < 0 ? -1 : cue.reply.turn.firstWord(cue.reply) + target;
  }

  #event(cue: HostedCue, at: number): Omit<CueEvent, 'status'> {
    const time = cue.time ?? at;
    return {
      turn: cue.reply.turn.id,
      index: cue.index,
      verb: cue.verb,
      args: cue.args,
      time,
      at,
      error: at - time,
      word: this.#wordOf(cue),
    };
  }

  #fire(cue: HostedCue): void {
    if (cue.status === 'done' || this.#disposed) return;
    this.#clearTimer(cue);
    const action = this.#actions[cue.verb];
    if (action === undefined) return this.#drop(cue, `unknown verb "${cue.verb}"`);
    const needed = action.assets?.(cue.args) ?? [];
    const loading = needed.find((a) => this.#assets.get(a.id)?.state === 'loading');
    if (loading !== undefined) {
      if (cue.status === 'waiting-asset') return;
      cue.status = 'waiting-asset';
      const timeout = this.#timers.setTimeout(
        () => {
          if (cue.status === 'waiting-asset') this.#drop(cue, `asset "${loading.id}" was not ready in time`);
        },
        (this.#o.holdTimeout ?? 10) * 1000,
      );
      const list = this.#assetWaiters.get(loading.id) ?? [];
      list.push(() => {
        this.#timers.clearTimeout(timeout);
        if (cue.status === 'waiting-asset') {
          cue.status = 'scheduled';
          this.#fire(cue);
        }
      });
      this.#assetWaiters.set(loading.id, list);
      return;
    }
    const failed = needed.find((a) => this.#assets.get(a.id)?.state !== 'ready');
    if (failed !== undefined) return this.#drop(cue, `asset "${failed.id}" is not ready`);
    const at = this.time;
    const time = cue.time ?? at;
    try {
      const mutations = action.run({
        scene: this.#o.scene,
        at: time,
        end: this.#spanEnd(cue, time),
        span: cue.span,
        args: cue.args,
        asset: (id) => this.#assets.get(id)?.ref,
      });
      for (const m of mutations) this.#o.scene.apply(m);
    } catch (error) {
      const code = (error as { code?: string }).code;
      this.#emitter.emit('error', {
        turn: cue.reply.turn.id,
        error:
          code?.startsWith('OMNI_LIVE_') === true
            ? (error as never)
            : liveError('OMNI_LIVE_CUE', `{${cue.verb} ${cue.args.join(' ')}} failed.`, { cause: error }),
      });
      return this.#drop(cue, (error as Error).message);
    }
    cue.status = 'done';
    cue.reply.turn.errors.push(at - time);
    this.#emitter.emit('cue', { ...this.#event(cue, at), status: 'fired' });
    this.#queueSummary();
  }

  /** A `~` span ends at the next cue: its heard time, else an estimate from the speaking rate. */
  #spanEnd(cue: HostedCue, time: number): number {
    if (!cue.span) return time;
    const reply = cue.reply;
    const next = reply.cues.find((c) => c.offset > cue.offset || (c.offset === cue.offset && c.index > cue.index));
    const until = next?.offset ?? reply.text.length;
    const target = next === undefined ? -1 : cueTarget(reply.align.spokenWords, next.offset, next.edge);
    const heard = target >= 0 ? reply.align.start(target) : null;
    if (heard !== null && heard > time) return heard;
    return time + Math.max(0.3, (until - cue.offset) * reply.align.rate);
  }

  #drop(cue: HostedCue, reason: string): void {
    if (cue.status === 'done') return;
    this.#clearTimer(cue);
    cue.status = 'done';
    cue.reply.turn.dropped++;
    this.#emitter.emit('cue', { ...this.#event(cue, this.time), status: 'dropped', reason });
  }

  #cancel(cue: HostedCue, at: number): void {
    if (cue.status === 'done') return;
    this.#clearTimer(cue);
    cue.status = 'done';
    cue.reply.turn.cancelled++;
    this.#emitter.emit('cue', { ...this.#event(cue, at), status: 'cancelled' });
  }

  #supersede(reply: Reply): void {
    if (reply.done) return;
    reply.status = 'superseded';
    for (const cue of reply.cues) {
      if (cue.status === 'done') continue;
      this.#clearTimer(cue);
      cue.status = 'done';
      reply.turn.dropped++;
      this.#emitter.emit('cue', { ...this.#event(cue, this.time), status: 'dropped', reason: 'its reply was never spoken' });
    }
  }

  // --- Client tools ---------------------------------------------------------

  #onData(payload: Uint8Array, topic?: string): void {
    if (this.#disposed || topic !== this.#protocol.agentTopic) return;
    let event: AgentEvent | null;
    try {
      event = this.#protocol.decodeAgentEvent(JSON.parse(new TextDecoder().decode(payload)));
    } catch (cause) {
      this.#error('OMNI_LIVE_HOSTED', 'An agent event is not JSON Omni can read.', cause);
      return;
    }
    if (event === null) return;
    if (event.kind === 'tool_call') void this.#runTool(event);
    else if (event.kind === 'interrupted') {
      const turn = this.#turn;
      if (turn !== null && !turn.ended) {
        const speaking = turn.replies.find((r) => r.status === 'speaking' || r.status === 'short');
        if (speaking !== undefined) this.#interruptTurn(turn);
      }
    }
  }

  async #runTool(call: Extract<AgentEvent, { kind: 'tool_call' }>): Promise<void> {
    const tool = this.#tools[call.name];
    const turnId = this.#turn?.id ?? this.#turnCount;
    let result: Json = null;
    let error: string | undefined;
    try {
      if (tool === undefined) throw liveError('OMNI_LIVE_TOOL', `This page has no tool "${call.name}".`);
      result = await tool(call.arguments, { scene: this.#o.scene, time: this.time, signal: this.#abort.signal });
    } catch (cause) {
      error = (cause as Error)?.message ?? String(cause);
      this.#error('OMNI_LIVE_TOOL', `The ${call.name} tool failed: ${error}`, cause, { tool: call.name });
    }
    if (this.#disposed) return;
    const fit = fitToolMessage(
      (r, e) =>
        this.#protocol.encodeClientEvent({
          kind: 'tool_result',
          id: call.id,
          name: call.name,
          result: r,
          ...(e === undefined ? {} : { error: e }),
        }),
      result,
      error,
      this.#o.maxMessageBytes,
    );
    if (fit.truncated && error === undefined) {
      this.#error('OMNI_LIVE_TOOL', `The ${call.name} result was cut to fit the message limit.`, undefined, {
        tool: call.name,
        bytes: fit.bytes,
      });
    }
    await this.#publish(fit.message);
    const errorText = typeof fit.message.error === 'string' ? fit.message.error : error;
    this.#emitter.emit('tool', {
      turn: turnId,
      id: call.id,
      name: call.name,
      arguments: call.arguments,
      bytes: fit.bytes,
      truncated: fit.truncated,
      ...(errorText === undefined ? {} : { error: errorText }),
    });
  }

  #builtinTools(): Record<string, ClientTool> {
    return {
      scene_state: (args) => this.#summary(args.values === true) as unknown as Json,
      snapshot: async (args) => {
        const capture = this.#o.snapshot;
        if (capture === undefined) throw liveError('OMNI_LIVE_TOOL', 'This page cannot take snapshots.');
        const source = args.source === 'camera' ? 'camera' : 'canvas';
        const shot = await capture(source);
        const id = `snap-${++this.#snapshots}`;
        this.#o.channel.send({ type: 'snapshot', id, mime: shot.mime, data: shot.data });
        return {
          snapshot: id,
          source,
          mime: shot.mime,
          ...(shot.width === undefined ? {} : { width: shot.width }),
          ...(shot.height === undefined ? {} : { height: shot.height }),
        };
      },
      goto_step: async (args, ctx) => {
        const step = args.step;
        if (typeof step !== 'string' && typeof step !== 'number')
          throw liveError('OMNI_LIVE_TOOL', 'goto_step needs `step`, a number or an id.');
        if (this.#o.gotoStep === undefined) throw liveError('OMNI_LIVE_TOOL', 'This lesson has no steps.');
        const result = await this.#o.gotoStep(step, ctx);
        this.#sendSummary();
        return result;
      },
      reset_board: () => {
        const at = this.time;
        const clear = this.#actions.clear ?? BUILTIN_ACTIONS.clear;
        const mutations = clear?.run({ scene: this.#o.scene, at, end: at, span: false, args: [] }) ?? [];
        for (const m of mutations) this.#o.scene.apply(m);
        this.#sendSummary();
        return { cleared: mutations.length };
      },
    };
  }

  async #send(event: ClientEvent): Promise<void> {
    await this.#publish(this.#protocol.encodeClientEvent(event));
  }

  async #publish(message: Record<string, unknown>): Promise<void> {
    try {
      await this.#o.room.localParticipant.publishData(encodeMessage(message) as Uint8Array<ArrayBuffer>, {
        reliable: true,
        topic: this.#protocol.clientTopic,
      });
    } catch (cause) {
      this.#error('OMNI_LIVE_HOSTED', 'A message to the agent could not be sent.', cause);
    }
  }

  // --- Scene summary --------------------------------------------------------

  #summary(values = false): SceneSummary {
    const scene = this.#o.scene;
    const t = Math.max(0, this.time);
    try {
      return summarize(scene, t, { values });
    } catch (cause) {
      this.#error('OMNI_LIVE_SCENE', 'The scene could not be evaluated for its summary.', cause);
      return { width: scene.ir.width, height: scene.ir.height, time: t, nodes: [] };
    }
  }

  #queueSummary(): void {
    if (this.#summaryQueued) return;
    this.#summaryQueued = true;
    queueMicrotask(() => {
      this.#summaryQueued = false;
      if (!this.#disposed) this.#sendSummary();
    });
  }

  /** Send the scene summary to the session, so the endpoint gives it to the model. */
  #sendSummary(): void {
    if (!this.#started || this.#disposed) return;
    const summary = this.#summary();
    while (JSON.stringify(summary).length > MAX_SUMMARY_CHARS && summary.nodes.length > 0) {
      summary.nodes = summary.nodes.slice(0, Math.floor(summary.nodes.length / 2));
    }
    this.#o.channel.send({ type: 'summary', summary });
  }

  // --- Helpers --------------------------------------------------------------

  #error(
    code: 'OMNI_LIVE_HOSTED' | 'OMNI_LIVE_TOOL' | 'OMNI_LIVE_ASSET' | 'OMNI_LIVE_SCENE' | 'OMNI_LIVE_SPEECH',
    message: string,
    cause?: unknown,
    details?: Record<string, unknown>,
  ): void {
    this.#emitter.emit('error', {
      turn: this.#turn?.id ?? this.#turnCount,
      error: liveError(code, message, {
        ...(cause === undefined ? {} : { cause }),
        ...(details === undefined ? {} : { details }),
      }),
    });
  }

  #setState(state: LiveState): void {
    if (state === this.#state || this.#state === 'disposed') return;
    const previous = this.#state;
    this.#state = state;
    this.#emitter.emit('state', { state, previous, turn: this.#turnCount });
  }

  #alive(): void {
    if (this.#disposed) throw liveError('OMNI_LIVE_DISPOSED', 'This engine was disposed.');
  }
}

function sameWord(a: string, b: string, lang?: string): boolean {
  const x = normalizeToken(a, lang)[0];
  const y = normalizeToken(b, lang)[0];
  return x !== undefined && y !== undefined && isNear(x, y);
}

/** Play the agent's audio: attach the track to a hidden element in the page. */
function defaultAttach(track: RoomAudioTrack): (() => void) | undefined {
  const element = track.attach();
  const doc = (globalThis as { document?: Document }).document;
  if (doc?.body !== undefined && element.isConnected !== true) {
    element.hidden = true;
    doc.body.append(element);
  }
  return () => {
    for (const el of track.detach()) el.remove();
  };
}

/** The hosted agent engine behind the LiveEngine interface. */
export function hostedEngine(options: HostedEngineOptions): HostedLiveEngine {
  return new HostedEngine(options);
}
