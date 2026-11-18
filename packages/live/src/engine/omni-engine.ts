/**
 * The Omni engine (R15.1 to R15.6): Omni's own cascade. The viewer's words
 * (typed, or transcribed after voice detection) go to the model through
 * @omni/llm; its reply streams into the cue-script parser, which emits one
 * unit per sentence. Speech is requested per unit with look-ahead (at least
 * two units ahead of the one playing), word times resolve each cue inside
 * its unit, and an audio-clock scheduler plays the units back to back on the
 * AudioContext and applies each cue's mutations when the clock reaches its
 * word. Assets a cue needs start loading when the cue is parsed; a unit whose
 * assets are not ready waits at its boundary up to 600 ms, then holds there.
 * Barge-in fades the turn out over 80 ms, cancels what is queued, keeps the
 * scene, and tells the model where it was interrupted.
 */
import { type AudioData, encodeWav } from '@omni/audio';
import type { AssetRef } from '@omni/core';
import type { Effort, LlmProvider, Message } from '@omni/llm';
import type { AudioDecoder, GuardOptions, SpeechProvider } from '@omni/speech/core';
import { liveError } from '../errors.ts';
import { promptCard } from '../prompt.ts';
import { BUILTIN_ACTIONS, type CueActions } from '../scene/actions.ts';
import type { LiveScene } from '../scene/live-scene.ts';
import { type SceneSummary, summarize } from '../scene/summary.ts';
import { CueStream, type CueUnit } from '../stream/cue-stream.ts';
import { realTimers, type Timers } from '../time.ts';
import type { VadSource } from '../vad/types.ts';
import { Emitter } from './emitter.ts';
import { cueStats } from './metrics.ts';
import { type AssetLoader, type AudioSink, loadedInfo } from './sink.ts';
import { speakUnit } from './speak.ts';
import { type PendingCue, type Segment, type Slot, Turn } from './turn.ts';
import type { CueEvent, InterruptInfo, LiveEngine, LiveEvents, LiveListener, LiveState, TurnMetrics } from './types.ts';

export type OmniEngineOptions = {
  /** The model, through @omni/llm (openaiCompatible to a local route, workersAi in a Worker, fakeLlm offline). */
  model: { provider: LlmProvider; model: string; effort?: Effort; maxOutputTokens?: number; temperature?: number };
  /** Speech and transcription: speechClient({ endpoint }) in a page, or any provider (fakeProvider offline). */
  speech: SpeechProvider;
  /** Where speech plays: createAudioOutput(ctx) from @omni/player. */
  audio: AudioSink;
  scene: LiveScene;
  voice?: string;
  /** Voices by speaker, for `@speaker:` turns. */
  voices?: Record<string, string>;
  /** BCP-47 tag of the lesson. Default "en". */
  lang?: string;
  speed?: number;
  /** Speech model id, passed to the provider. */
  speechModel?: string;
  /** Cue verbs, merged over the built-ins. */
  actions?: CueActions;
  /** Loads an asset a cue needs; resolves when it can be drawn. Default: ready at once. */
  loadAsset?: AssetLoader;
  /** Decodes speech audio. Default: WAV and PCM (@omni/speech's pure decoder). */
  decode?: AudioDecoder;
  /** Units requested ahead of the one playing. Default 2, at least 1. */
  lookahead?: number;
  /** Seconds a unit waits at its boundary for an asset before holding. Default 0.6. */
  readyWait?: number;
  /** Seconds a unit holds for an asset before its cue is dropped. Default 10. */
  holdTimeout?: number;
  /** Barge-in fade in seconds. Default 0.08. */
  fade?: number;
  timers?: Timers;
  vad?: VadSource;
  /** What the lesson is about, for the prompt card. */
  instructions?: string;
  /** Messages of history sent with each turn. Default 12. */
  maxHistory?: number;
  /** Units longer than this split at a clause or space. Default 280 characters. */
  maxSentenceChars?: number;
  guard?: GuardOptions;
};

/** What a session recorded: the scene's mutation log is in `scene.log`. */
export type Recording = {
  scene: LiveScene;
  /** Speech as heard, in session time; `cut` is where a barge-in faded it out. */
  segments: Segment[];
  /** Session seconds recorded. */
  duration: number;
};

const EPS = 0.0005;

class OmniEngine implements LiveEngine {
  readonly kind = 'omni';
  readonly #o: Required<
    Pick<OmniEngineOptions, 'lookahead' | 'readyWait' | 'holdTimeout' | 'fade' | 'lang' | 'maxHistory'>
  > &
    OmniEngineOptions;
  readonly #actions: CueActions;
  readonly #timers: Timers;
  readonly #emitter = new Emitter<LiveEvents>();
  readonly #assets = new Map<string, { state: 'loading' | 'ready' | 'failed'; ref: AssetRef; error?: unknown }>();
  readonly #assetAbort = new AbortController();
  readonly #history: Message[] = [];
  readonly #segments: Segment[] = [];
  readonly #vadOff: (() => void)[] = [];
  #state: LiveState = 'idle';
  #started = false;
  #disposed = false;
  #sessionStart = 0;
  #turnCount = 0;
  #turn: Turn | null = null;
  #interrupted: { interruptedAt: number; heard: string; sceneSummary: SceneSummary } | null = null;

  constructor(options: OmniEngineOptions) {
    if (options.model?.provider === undefined || typeof options.model.model !== 'string') {
      throw liveError('OMNI_LIVE_BAD_OPTIONS', 'omniEngine needs `model: { provider, model }`.');
    }
    if (options.speech === undefined) throw liveError('OMNI_LIVE_BAD_OPTIONS', 'omniEngine needs `speech`.');
    if (options.audio === undefined) throw liveError('OMNI_LIVE_BAD_OPTIONS', 'omniEngine needs `audio`.');
    if (options.scene === undefined) throw liveError('OMNI_LIVE_BAD_OPTIONS', 'omniEngine needs `scene`.');
    const lookahead = options.lookahead ?? 2;
    if (!(Number.isInteger(lookahead) && lookahead >= 1)) {
      throw liveError('OMNI_LIVE_BAD_OPTIONS', `lookahead must be a whole number of at least 1, got ${lookahead}.`);
    }
    for (const name of ['readyWait', 'holdTimeout', 'fade'] as const) {
      const v = options[name];
      if (v !== undefined && !(Number.isFinite(v) && v >= 0)) {
        throw liveError('OMNI_LIVE_BAD_OPTIONS', `${name} must be 0 or more seconds, got ${String(v)}.`);
      }
    }
    this.#o = {
      ...options,
      lookahead,
      readyWait: options.readyWait ?? 0.6,
      holdTimeout: options.holdTimeout ?? 10,
      fade: options.fade ?? 0.08,
      lang: options.lang ?? 'en',
      maxHistory: options.maxHistory ?? 12,
    };
    this.#actions = { ...BUILTIN_ACTIONS, ...(options.actions ?? {}) };
    this.#timers = options.timers ?? realTimers;
  }

  get state(): LiveState {
    return this.#state;
  }

  get time(): number {
    return this.#o.audio.clock.now() - this.#sessionStart;
  }

  /** Session seconds of a context time. */
  #session(context: number): number {
    return context - this.#sessionStart;
  }

  on<K extends keyof LiveEvents>(event: K, listener: LiveListener<K>): () => void {
    return this.#emitter.on(event, listener);
  }

  async start(): Promise<void> {
    this.#alive();
    if (this.#started) return;
    this.#started = true;
    this.#sessionStart = this.#o.audio.clock.now();
    const vad = this.#o.vad;
    if (vad !== undefined) {
      this.#vadOff.push(
        vad.on('speech-start', () => {
          if (this.#disposed) return;
          this.interrupt();
          this.#setState('listening');
        }),
        vad.on('speech-end', ({ audio }) => {
          if (this.#disposed) return;
          void this.#transcribeAndSend(audio);
        }),
      );
      await vad.start();
    }
  }

  async #transcribeAndSend(audio: AudioData | null): Promise<void> {
    const inputAt = this.time;
    const speech = this.#o.speech;
    if (audio === null || speech.transcribe === undefined) {
      this.#setState('idle');
      return;
    }
    try {
      const wav = encodeWav(audio, { format: 's16' });
      const transcript = await speech.transcribe({ audio: wav, mime: 'audio/wav', lang: this.#o.lang });
      const text = transcript.text.trim();
      if (text === '') {
        this.#setState('idle');
        return;
      }
      await this.#send(text, inputAt);
    } catch (cause) {
      this.#emitter.emit('error', {
        turn: this.#turnCount,
        error: liveError('OMNI_LIVE_SPEECH', 'Transcribing what the viewer said failed.', { cause }),
      });
      this.#setState('idle');
    }
  }

  sendText(text: string): Promise<TurnMetrics> {
    this.#alive();
    if (!this.#started) throw liveError('OMNI_LIVE_NOT_STARTED', 'Call start() before sendText().');
    return this.#send(text, this.time);
  }

  #send(text: string, inputAt: number): Promise<TurnMetrics> {
    if (this.#turn !== null && !this.#turn.ended) this.interrupt();
    const turn = new Turn(
      ++this.#turnCount,
      text,
      inputAt,
      new CueStream({
        directions: this.#o.speech.capabilities.directions,
        ...(this.#o.maxSentenceChars === undefined ? {} : { maxChars: this.#o.maxSentenceChars }),
        ...(this.#o.guard === undefined ? {} : { guard: this.#o.guard }),
      }),
    );
    this.#turn = turn;
    this.#emitter.emit('transcript', { turn: turn.id, role: 'user', text, final: true });
    this.#setState('thinking');
    void this.#runModel(turn);
    return turn.done;
  }

  async #runModel(turn: Turn): Promise<void> {
    const o = this.#o;
    const system = promptCard({
      actions: this.#actions,
      summary: this.#summary(turn.id, Math.max(0, turn.inputAt)),
      theme: o.scene.theme,
      lang: o.lang,
      interrupted: this.#interrupted,
      ...(o.instructions === undefined ? {} : { instructions: o.instructions }),
    });
    this.#interrupted = null;
    const messages: Message[] = [...this.#history.slice(-o.maxHistory), { role: 'user', content: turn.text }];
    try {
      const request = {
        model: o.model.model,
        system,
        messages,
        signal: turn.controller.signal,
        ...(o.model.effort === undefined ? {} : { effort: o.model.effort }),
        ...(o.model.maxOutputTokens === undefined ? {} : { maxOutputTokens: o.model.maxOutputTokens }),
        ...(o.model.temperature === undefined ? {} : { temperature: o.model.temperature }),
      };
      for await (const event of o.model.provider.stream(request)) {
        if (turn.ended) return;
        if (event.type === 'text') {
          turn.firstText ??= this.time - turn.inputAt;
          for (const unit of turn.stream.push(event.text)) this.#addUnit(turn, unit);
          this.#pump(turn);
        } else if (event.type === 'usage') turn.metrics.modelUsd += event.cost.usd;
      }
      if (turn.ended) return;
      for (const unit of turn.stream.flush()) this.#addUnit(turn, unit);
    } catch (cause) {
      if (turn.ended) return;
      this.#emitter.emit('error', {
        turn: turn.id,
        error: liveError('OMNI_LIVE_MODEL', 'The model stream failed.', { cause }),
      });
    }
    turn.streamDone = true;
    this.#pump(turn);
  }

  /** The scene summary, or an empty one (with an error event) when the scene cannot be evaluated. */
  #summary(turn: number, t: number): SceneSummary {
    const scene = this.#o.scene;
    try {
      return summarize(scene, t);
    } catch (cause) {
      this.#emitter.emit('error', {
        turn,
        error: liveError('OMNI_LIVE_SCENE', 'The scene could not be evaluated for its summary.', { cause }),
      });
      return { width: scene.ir.width, height: scene.ir.height, time: t, nodes: [] };
    }
  }

  #addUnit(turn: Turn, unit: CueUnit): void {
    const slot: Slot = { unit, requested: false, speech: 'none', assets: new Set() };
    turn.slots.push(slot);
    if (unit.error !== null) this.#emitter.emit('error', { turn: turn.id, error: unit.error });
    // Readiness: start preparing each cue's assets as soon as it is parsed (R15.2).
    for (const cue of unit.cues) {
      const action = cue.kind === 'cue' ? this.#actions[cue.verb] : undefined;
      for (const { id, asset } of action?.assets?.(cue.args) ?? []) {
        slot.assets.add(id);
        if (this.#assets.has(id)) continue;
        const load = this.#o.loadAsset;
        if (load === undefined) {
          this.#assets.set(id, { state: 'ready', ref: asset });
          continue;
        }
        this.#assets.set(id, { state: 'loading', ref: asset });
        load(asset, id, this.#assetAbort.signal).then(
          (info) => {
            this.#assets.set(id, { state: 'ready', ref: { ...asset, ...loadedInfo(info) } });
            if (this.#turn !== null) this.#pump(this.#turn);
          },
          (error: unknown) => {
            this.#assets.set(id, { state: 'failed', ref: asset, error });
            this.#emitter.emit('error', {
              turn: this.#turnCount,
              error: liveError('OMNI_LIVE_ASSET', `Asset "${id}" (${asset.src}) failed to load; its cue is dropped.`, {
                cause: error,
                details: { id, src: asset.src },
              }),
            });
            if (this.#turn !== null) this.#pump(this.#turn);
          },
        );
      }
    }
  }

  #request(turn: Turn, slot: Slot): void {
    slot.requested = true;
    slot.speech = 'pending';
    const unit = slot.unit;
    if (unit.blocked.length > 0) {
      slot.speech = 'failed';
      slot.skipped = true;
      this.#emitter.emit('error', {
        turn: turn.id,
        error: liveError('OMNI_LIVE_SPEECH', `The guard blocked a sentence, so it is not spoken: ${unit.text}`, {
          details: { issues: unit.blocked.map((i) => ({ category: i.category, text: i.text })) },
        }),
      });
      return;
    }
    if (unit.words.length > 0) turn.metrics.speechRequests++;
    const o = this.#o;
    const voice = (unit.speaker === null ? undefined : o.voices?.[unit.speaker]) ?? o.voice;
    speakUnit(unit, {
      speech: o.speech,
      lang: o.lang,
      signal: turn.controller.signal,
      ...(voice === undefined ? {} : { voice }),
      ...(o.speed === undefined ? {} : { speed: o.speed }),
      ...(o.speechModel === undefined ? {} : { model: o.speechModel }),
      ...(o.decode === undefined ? {} : { decode: o.decode }),
    }).then(
      (result) => {
        if (turn.ended) return;
        slot.result = result;
        slot.speech = 'ready';
        this.#pump(turn);
      },
      (error: unknown) => {
        if (turn.ended) return;
        slot.speech = 'failed';
        slot.skipped = true;
        this.#emitter.emit('error', {
          turn: turn.id,
          error:
            (error as { code?: string })?.code === 'OMNI_LIVE_SPEECH'
              ? (error as never)
              : liveError('OMNI_LIVE_SPEECH', `Speech for "${unit.text}" failed.`, { cause: error }),
        });
        this.#pump(turn);
      },
    );
  }

  #timer(turn: Turn, contextTime: number, fn: () => void): void {
    const delay = Math.max(0, (contextTime - this.#o.audio.clock.now()) * 1000);
    const handle = this.#timers.setTimeout(() => {
      turn.timers.delete(handle);
      if (!turn.ended) fn();
    }, delay);
    turn.timers.add(handle);
  }

  /** Advance the turn: request speech in the look-ahead window, schedule ready units, finish. */
  #pump(turn: Turn): void {
    if (turn.ended || this.#disposed) return;
    const o = this.#o;
    const now = o.audio.clock.now();
    // The unit playing: the last one whose start has been reached.
    let playing = -1;
    turn.slots.forEach((s, i) => {
      if (s.start !== undefined && s.start <= now + EPS) playing = i;
    });
    const anchor = Math.max(playing, 0);
    for (let i = 0; i < turn.slots.length && i <= anchor + o.lookahead; i++) {
      const s = turn.slots[i] as Slot;
      if (!s.requested) this.#request(turn, s);
    }
    if (playing >= 0) {
      const ahead = turn.slots.filter((s, i) => i > playing && s.requested && s.unit.words.length > 0).length;
      turn.metrics.maxLookahead = Math.max(turn.metrics.maxLookahead, ahead);
    }

    while (turn.scheduled < turn.slots.length) {
      const slot = turn.slots[turn.scheduled] as Slot;
      if (slot.speech === 'pending' || slot.speech === 'none') break;
      const planned = turn.cursor === null ? null : turn.cursor + slot.unit.pauseBefore;
      if (slot.skipped === true) {
        this.#placeCues(
          turn,
          slot,
          Math.max(planned ?? now, now),
          0,
          slot.unit.blocked.length > 0 ? 'blocked by the guard' : undefined,
        );
        turn.scheduled++;
        continue;
      }
      // Readiness at the sentence boundary.
      const waiting = [...slot.assets].filter((id) => this.#assets.get(id)?.state === 'loading');
      if (waiting.length > 0) {
        slot.boundary ??= Math.max(planned ?? o.audio.earliest(), now);
        const since = now - slot.boundary;
        if (since < -EPS) {
          this.#timer(turn, slot.boundary, () => this.#pump(turn));
          break;
        }
        if (since >= o.holdTimeout - EPS) {
          for (const id of waiting) {
            const entry = this.#assets.get(id);
            if (entry !== undefined) this.#assets.set(id, { ...entry, state: 'failed', error: 'timeout' });
            this.#emitter.emit('error', {
              turn: turn.id,
              error: liveError(
                'OMNI_LIVE_ASSET',
                `Asset "${id}" was not ready ${o.holdTimeout} s after its sentence was due; its cue is dropped.`,
                {
                  details: { id, holdTimeout: o.holdTimeout },
                },
              ),
            });
          }
        } else {
          const holding = since >= o.readyWait - EPS;
          if (holding && slot.held !== true) {
            slot.held = true;
            turn.metrics.holds++;
            this.#setState('holding');
          }
          const nextCheck = holding ? slot.boundary + o.holdTimeout : slot.boundary + o.readyWait;
          this.#timer(turn, nextCheck, () => this.#pump(turn));
          break;
        }
      }
      const result = slot.result;
      if (result === undefined) break;
      const start = Math.max(planned ?? 0, o.audio.earliest());
      if (planned !== null && start > planned + 0.005) {
        const delay = start - planned;
        if (slot.boundary !== undefined) {
          turn.metrics.waited += Math.min(delay, o.readyWait);
          turn.metrics.held += Math.max(0, delay - o.readyWait);
        } else if (slot.unit.words.length > 0) turn.metrics.underruns++;
      }
      if (result.duration > 0) {
        slot.handle = o.audio.play(result.audio, start, { group: turn.group });
        const at = this.#session(start);
        this.#segments.push({
          turn: turn.id,
          start: at,
          audio: result.audio,
          cut: null,
          fade: 0,
          words: result.words.map((w, k) => ({
            text: slot.unit.words[k]?.text ?? '',
            start: at + w.start,
            end: at + w.end,
          })),
        });
      }
      slot.start = start;
      slot.end = start + result.duration;
      turn.cursor = slot.end + slot.unit.pauseAfter;
      turn.scheduled++;
      if (slot.unit.words.length > 0) {
        turn.metrics.sentences++;
        turn.metrics.words += slot.unit.words.length;
      }
      this.#placeCues(turn, slot, start, result.duration);
      this.#timer(turn, start, () => this.#onUnitStart(turn, slot));
    }
    this.#armCues(turn);
    // Finished when the stream ended, every unit is scheduled, every cue is out and the audio is done.
    if (turn.streamDone && turn.scheduled === turn.slots.length && turn.pending.length === 0) {
      const last = turn.cursor ?? now;
      if (now + EPS >= last) this.#finish(turn);
      else this.#timer(turn, last, () => this.#pump(turn));
    }
  }

  #onUnitStart(turn: Turn, slot: Slot): void {
    if (turn.firstAudio === null && slot.unit.words.length > 0) {
      turn.firstAudio = this.#session(slot.start as number) - turn.inputAt;
    }
    if (slot.unit.words.length > 0) {
      turn.started++;
      this.#setState('speaking');
      this.#emitter.emit('transcript', { turn: turn.id, role: 'assistant', text: turn.spokenText(), final: false });
    }
    this.#pump(turn);
  }

  /** Queue a unit's cues at their word times (context seconds). */
  #placeCues(turn: Turn, slot: Slot, start: number, duration: number, drop?: string): void {
    const timed = slot.result?.timed;
    slot.unit.cues.forEach((cue, k) => {
      if (cue.kind !== 'cue') return;
      const r = timed?.[k];
      const due = start + (r?.start ?? 0);
      const end = start + (r?.end ?? duration);
      const entry: PendingCue = { slot, cue, due, end, ...(drop === undefined ? {} : { drop }) };
      // Keep the queue in time order, script order among equal times.
      let i = turn.pending.length;
      while (i > 0 && (turn.pending[i - 1] as PendingCue).due > due) i--;
      turn.pending.splice(i, 0, entry);
    });
  }

  #armCues(turn: Turn): void {
    if (turn.cueTimer !== null) {
      this.#timers.clearTimeout(turn.cueTimer);
      turn.timers.delete(turn.cueTimer);
      turn.cueTimer = null;
    }
    const first = turn.pending[0];
    if (first === undefined) return;
    const now = this.#o.audio.clock.now();
    // The audio clock moves in device-buffer steps, so wake at the due time and re-check.
    const delay = Math.max(first.due - now, 0) * 1000;
    const handle = this.#timers.setTimeout(
      () => {
        turn.timers.delete(handle);
        turn.cueTimer = null;
        if (!turn.ended) this.#fireDue(turn);
      },
      first.due - now <= EPS ? 0 : Math.max(1, delay),
    );
    turn.cueTimer = handle;
    turn.timers.add(handle);
  }

  #fireDue(turn: Turn): void {
    const now = this.#o.audio.clock.now();
    while (turn.pending.length > 0 && (turn.pending[0] as PendingCue).due <= now + EPS) {
      this.#fire(turn, turn.pending.shift() as PendingCue, now);
    }
    this.#armCues(turn);
    if (turn.pending.length === 0) this.#pump(turn);
  }

  #fire(turn: Turn, p: PendingCue, now: number): void {
    const o = this.#o;
    const time = this.#session(p.due);
    const at = this.#session(now);
    const base: Omit<CueEvent, 'status'> = {
      turn: turn.id,
      index: p.cue.index,
      verb: p.cue.verb,
      args: p.cue.args,
      time,
      at,
      error: at - time,
      word: p.cue.next >= 0 ? p.slot.unit.firstWord + p.cue.next : -1,
    };
    let reason = p.drop;
    const action = this.#actions[p.cue.verb];
    if (reason === undefined && action === undefined) reason = `unknown verb "${p.cue.verb}"`;
    if (reason === undefined) {
      const failed = (action?.assets?.(p.cue.args) ?? []).find((a) => this.#assets.get(a.id)?.state !== 'ready');
      if (failed !== undefined) reason = `asset "${failed.id}" is not ready`;
    }
    if (reason === undefined && action !== undefined) {
      try {
        const mutations = action.run({
          scene: o.scene,
          at: time,
          end: this.#session(p.end),
          span: p.cue.span,
          args: p.cue.args,
          asset: (id) => this.#assets.get(id)?.ref,
        });
        for (const m of mutations) o.scene.apply(m);
      } catch (error) {
        reason = (error as Error).message;
        this.#emitter.emit('error', {
          turn: turn.id,
          error:
            (error as { code?: string }).code?.startsWith('OMNI_LIVE_') === true
              ? (error as never)
              : liveError('OMNI_LIVE_CUE', `{${p.cue.verb} ${p.cue.args.join(' ')}} failed.`, { cause: error }),
        });
      }
    }
    if (reason === undefined) {
      turn.errors.push(at - time);
      this.#emitter.emit('cue', { ...base, status: 'fired' });
    } else {
      turn.dropped++;
      this.#emitter.emit('cue', { ...base, status: 'dropped', reason });
    }
  }

  #metrics(turn: Turn): TurnMetrics {
    return {
      turn: turn.id,
      engine: this.kind,
      firstAudio: turn.firstAudio,
      firstText: turn.firstText,
      ...turn.metrics,
      cues: cueStats(turn.errors, turn.dropped, turn.cancelled),
    };
  }

  #clearTimers(turn: Turn): void {
    for (const h of turn.timers) this.#timers.clearTimeout(h);
    turn.timers.clear();
    turn.cueTimer = null;
  }

  #remember(user: string, assistant: string): void {
    // A turn that failed before the model said anything still keeps the turns in step (user, assistant), and an empty
    // assistant message is refused by every model adapter, which would fail each turn after it.
    const said = assistant === '' ? '(no answer: the turn failed)' : assistant;
    this.#history.push({ role: 'user', content: user }, { role: 'assistant', content: said });
    while (this.#history.length > this.#o.maxHistory) this.#history.shift();
  }

  #finish(turn: Turn): void {
    if (turn.ended) return;
    turn.ended = true;
    this.#clearTimers(turn);
    this.#remember(turn.text, turn.stream.received.trim());
    this.#emitter.emit('transcript', { turn: turn.id, role: 'assistant', text: turn.spokenText(), final: true });
    const metrics = this.#metrics(turn);
    this.#emitter.emit('metrics', metrics);
    if (this.#turn === turn) this.#setState('idle');
    turn.resolve(metrics);
  }

  interrupt(): InterruptInfo | null {
    this.#alive();
    if (!this.#started) throw liveError('OMNI_LIVE_NOT_STARTED', 'Call start() before interrupt().');
    const turn = this.#turn;
    if (turn === null || turn.ended) return null;
    const o = this.#o;
    const now = o.audio.clock.now();
    const fade = o.audio.fade(turn.group, o.fade);
    // The word being heard: the last word whose start has been reached.
    let interruptedAt = -1;
    const heardWords: string[] = [];
    for (const s of turn.slots) {
      if (s.start === undefined || s.start > now || s.result === undefined) continue;
      s.result.words.forEach((w, k) => {
        if ((s.start as number) + w.start <= now + EPS) {
          interruptedAt = s.unit.firstWord + k;
          heardWords.push(s.unit.words[k]?.text ?? '');
        }
      });
    }
    turn.ended = true;
    turn.controller.abort();
    this.#clearTimers(turn);
    const at = this.#session(now);
    for (const p of turn.pending) {
      turn.cancelled++;
      const time = this.#session(p.due);
      this.#emitter.emit('cue', {
        turn: turn.id,
        index: p.cue.index,
        verb: p.cue.verb,
        args: p.cue.args,
        time,
        at,
        error: at - time,
        word: p.cue.next >= 0 ? p.slot.unit.firstWord + p.cue.next : -1,
        status: 'cancelled',
      });
    }
    turn.pending.length = 0;
    // The recording keeps what was heard: segments that had started, cut at the fade.
    for (let i = this.#segments.length - 1; i >= 0; i--) {
      const seg = this.#segments[i] as Segment;
      if (seg.turn !== turn.id) continue;
      if (seg.start > at + EPS) this.#segments.splice(i, 1);
      else {
        seg.cut = at;
        seg.fade = o.fade;
      }
    }
    const heard = heardWords.join(' ');
    turn.metrics.interrupted = true;
    turn.metrics.interruptedAt = interruptedAt;
    const info: InterruptInfo = { turn: turn.id, interruptedAt, heard, at, silentAt: this.#session(fade.to) };
    this.#interrupted = { interruptedAt, heard, sceneSummary: this.#summary(turn.id, at) };
    this.#remember(turn.text, heard === '' ? '(interrupted before speaking)' : `${heard} (interrupted)`);
    this.#emitter.emit('interrupt', info);
    this.#emitter.emit('transcript', { turn: turn.id, role: 'assistant', text: heard, final: true });
    const metrics = this.#metrics(turn);
    this.#emitter.emit('metrics', metrics);
    this.#setState('idle');
    turn.resolve(metrics);
    return info;
  }

  /** The session so far, for compileRecording. */
  recording(): Recording {
    return { scene: this.#o.scene, segments: this.#segments.map((s) => ({ ...s })), duration: Math.max(0, this.time) };
  }

  async dispose(): Promise<void> {
    if (this.#disposed) return;
    if (this.#started && this.#turn !== null && !this.#turn.ended) this.interrupt();
    this.#disposed = true;
    this.#assetAbort.abort();
    for (const off of this.#vadOff) off();
    this.#o.vad?.stop();
    this.#setState('disposed');
    this.#emitter.clear();
  }

  #setState(state: LiveState): void {
    if (state === this.#state) return;
    const previous = this.#state;
    this.#state = state;
    this.#emitter.emit('state', { state, previous, turn: this.#turnCount });
  }

  #alive(): void {
    if (this.#disposed) throw liveError('OMNI_LIVE_DISPOSED', 'This engine was disposed.');
  }
}

export type OmniLiveEngine = LiveEngine & { recording(): Recording };

/** The Omni engine: Omni's own cascade behind the LiveEngine interface. */
export function omniEngine(options: OmniEngineOptions): OmniLiveEngine {
  return new OmniEngine(options);
}
