/**
 * One live lesson, from the page's side. It asks `engines.ts` (loaded when the
 * lesson starts, because it is the heavy half) to build what the engines need
 * and to start the one the person chose, and turns the engine's events into the
 * state the page draws: transcript lines, the word being spoken, cues on the
 * strip, the microphone, the budget and any problem. The engines are @omni/live's
 * own; nothing of them is reimplemented here.
 */
import type { CueEvent, LiveEngine, LiveState, StepInfo, ToolEvent, TranscriptEvent } from '@omni/live';
import { ApiError } from '../api.ts';
import { budgetStore, refreshBudget } from '../session.ts';
import { createStore } from '../store.ts';
import { themeColors } from '../theme.ts';
import type { Opened } from './engines.ts';
import type { MicStatus } from './mic.ts';
import { describe, micProblem, type Problem, statusOf } from './problems.ts';
import type { Lang, Topic } from './topics.ts';
import { addedText, type SpokenUnit, splitWords, wordAt } from './words.ts';

export type EngineKind = 'omni' | 'hosted';

export type Line = { id: number; turn: number; role: 'user' | 'assistant'; text: string; final: boolean };

export type CueMark = {
  key: number;
  verb: string;
  args: string[];
  /** Session seconds when it was applied (or dropped, or cancelled). */
  at: number;
  status: CueEvent['status'];
  reason?: string;
};

/** Where a hosted lesson on the platform's own model is in its plan. */
export type PlanStep = { number: number; of: number; title: string };

export type LessonState = {
  phase: 'setup' | 'preparing' | 'live';
  /** What the page is doing while it prepares. */
  step: string;
  /** The step of the lesson plan the tutor is in, for a hosted lesson on the platform's own model. */
  plan: PlanStep | null;
  engine: EngineKind;
  lang: Lang;
  topicId: string;
  /** The engine's own state: idle, listening, thinking, speaking, holding. */
  engineState: LiveState;
  lines: Line[];
  /** The word being spoken: which line, and which word of it. */
  active: { line: number; word: number } | null;
  cues: CueMark[];
  /** Seconds since the lesson started. */
  elapsed: number;
  /** A turn is in progress. */
  busy: boolean;
  mic: MicStatus;
  /** 0 to 1. */
  level: number;
  /** The talk button is held. */
  talking: boolean;
  problem: Problem | null;
  turns: number;
  /** The last lesson, for the setup page to mention. */
  ended: { turns: number; topic: string } | null;
};

const INITIAL: LessonState = {
  phase: 'setup',
  step: '',
  plan: null,
  engine: 'omni',
  lang: 'en',
  topicId: '',
  engineState: 'idle',
  lines: [],
  active: null,
  cues: [],
  elapsed: 0,
  busy: false,
  mic: 'idle',
  level: 0,
  talking: false,
  problem: null,
  turns: 0,
  ended: null,
};

export type StartOptions = {
  canvas: HTMLCanvasElement;
  topic: Topic;
  lang: Lang;
  engine: EngineKind;
  /** The model the studio serves for Omni's own engine (from /api/config); null when none is set. */
  model: string | null;
  /** Who writes a hosted lesson's replies (from /api/config). */
  hostedModel: 'platform' | 'custom';
};

/** `?debug` on the page's address makes a lesson log its cues, tools and steps to the console, with times. */
const DEBUG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug');

export class Lesson {
  readonly store = createStore<LessonState>({ ...INITIAL });
  #opened: Opened | null = null;
  #engine: LiveEngine | null = null;
  #ctx: AudioContext | null = null;
  #ticker: ReturnType<typeof setInterval> | undefined;
  #kind: EngineKind = 'omni';
  #units: SpokenUnit[] = [];
  #heard = new Map<number, string>();
  #lineId = 0;
  #cueKey = 0;
  /** The turn of the opening request, which the transcript does not show as something the viewer said. */
  #openingTurn: number | null = null;
  #lastAsk = '';
  #off: (() => void)[] = [];
  #alive = false;

  get #state(): LessonState {
    return this.store.get();
  }

  #set(patch: Partial<LessonState>): void {
    this.store.set(patch);
  }

  /** Start a lesson. The call must come from a click: the browser lets audio start only then. */
  async start(options: StartOptions): Promise<void> {
    if (this.#state.phase !== 'setup') return;
    const { topic, lang } = options;
    if (options.engine === 'omni' && options.model === null) {
      this.#set({ ...INITIAL, problem: this.#startProblem(new ApiError(503, { code: 'OMNI_STUDIO_NOT_CONFIGURED' })) });
      return;
    }
    this.#kind = options.engine;
    this.#set({
      ...INITIAL,
      phase: 'preparing',
      step: 'Opening the lesson…',
      engine: options.engine,
      lang,
      topicId: topic.id,
      mic: 'asking',
    });
    this.#alive = true;
    try {
      // The audio context starts here, inside the click, before anything is awaited.
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      this.#ctx = ctx;
      await ctx.resume();
      const { openLesson } = await import('./engines.ts');
      const opened = await openLesson({
        ctx,
        canvas: options.canvas,
        topic,
        lang,
        engine: options.engine,
        model: options.model,
        hostedModel: options.hostedModel,
        colors: themeColors(),
        onProgress: (step) => this.#set({ step }),
        onStep: (info) => this.#onPlanStep(info),
        onMic: (mic) => {
          this.#set({ mic });
          if (mic === 'blocked' || mic === 'missing' || mic === 'unsupported') {
            if (this.#state.problem === null) this.#set({ problem: micProblem(mic) });
          }
        },
        onLevel: (level) => this.#set({ level }),
        onConnection: (up) => this.#onConnection(up),
        onEngine: (engine) => {
          this.#engine = engine;
          this.#wire(engine);
        },
      });
      if (!this.#alive) {
        await opened.close();
        return;
      }
      this.#opened = opened;
      addEventListener('offline', this.#onOffline);
      addEventListener('online', this.#onOnline);
      this.#ticker = setInterval(() => this.#tick(), 90);
      this.#set({ phase: 'live', step: '' });
      // The opening: the viewer's first words, which the page sends for them.
      this.#ask(topic.opening[lang], true);
    } catch (error) {
      await this.#teardown();
      this.#set({ ...INITIAL, problem: this.#startProblem(error) });
    }
  }

  #onConnection(up: boolean): void {
    if (!this.#alive) return;
    if (!up) {
      this.#set({
        problem: {
          kind: 'connection',
          title: 'The connection dropped',
          body: 'The lesson lost its link to the studio and is trying again. Cues that arrive late are applied when it is back.',
        },
      });
    } else if (this.#state.problem?.kind === 'connection') this.#set({ problem: null });
  }

  #wire(engine: LiveEngine): void {
    this.#off.push(
      engine.on('transcript', (e) => this.#onTranscript(e)),
      engine.on('cue', (e) => this.#onCue(e)),
      engine.on('tool', (e) => this.#onTool(e)),
      engine.on('state', (e) => {
        this.#log('state', { state: e.state });
        this.#set({
          engineState: e.state,
          busy: e.state === 'thinking' || e.state === 'speaking' || e.state === 'holding',
        });
      }),
      engine.on('metrics', () => {
        this.#set({ turns: this.#state.turns + 1 });
        void refreshBudget(this.#opened?.sessionId);
      }),
      engine.on('error', (e) => void this.#onError(e.error)),
    );
  }

  #onTranscript(e: TranscriptEvent): void {
    if (e.role === 'user') {
      if (e.turn === this.#openingTurn) return;
      this.#addLine({ turn: e.turn, role: 'user', text: e.text, final: true });
      return;
    }
    const before = this.#heard.get(e.turn) ?? '';
    this.#log('transcript', {
      turn: e.turn,
      role: e.role,
      final: e.final,
      length: e.text.length,
      text: e.text.slice(-80),
    });
    if (!e.final && this.#kind === 'omni') {
      // A sentence just began to play: remember when, and what the voice said about its words.
      const added = addedText(before, e.text);
      this.#units.push({
        start: this.#engine?.time ?? 0,
        offset: splitWords(before).length,
        count: splitWords(added).length,
        voice: this.#opened?.take(added) ?? null,
      });
    }
    this.#heard.set(e.turn, e.text);
    const lines = this.#state.lines;
    const at = lines.findIndex((l) => l.turn === e.turn && l.role === 'assistant');
    // A turn that failed before the tutor said anything leaves no empty "Tutor" line behind.
    if (at < 0 && e.text.trim() === '') return;
    if (at < 0) this.#addLine({ turn: e.turn, role: 'assistant', text: e.text, final: e.final });
    else this.#set({ lines: lines.map((l, i) => (i === at ? { ...l, text: e.text, final: e.final } : l)) });
    if (e.final) {
      this.#units = [];
      this.#set({ active: null });
    }
  }

  #onPlanStep(info: StepInfo): void {
    this.#log('step', { index: info.index, id: info.id });
    this.#set({ plan: info.index >= info.of ? null : { number: info.number, of: info.of, title: info.title } });
  }

  #onTool(e: ToolEvent): void {
    this.#log('tool', {
      name: e.name,
      arguments: e.arguments,
      bytes: e.bytes,
      ...(e.error === undefined ? {} : { error: e.error }),
    });
  }

  /** The console line a debug run reads: what happened, the session time and the page's own clock. */
  #log(kind: string, data: Record<string, unknown>): void {
    if (!DEBUG) return;
    console.debug(
      'omni-lesson',
      JSON.stringify({
        kind,
        session: Math.round((this.#engine?.time ?? 0) * 1000) / 1000,
        page: Math.round(performance.now()),
        ...data,
      }),
    );
  }

  #addLine(line: Omit<Line, 'id'>): void {
    this.#set({ lines: [...this.#state.lines, { ...line, id: ++this.#lineId }] });
  }

  #onCue(e: CueEvent): void {
    this.#log('cue', {
      verb: e.verb,
      args: e.args,
      status: e.status,
      time: Math.round(e.time * 1000) / 1000,
      at: Math.round(e.at * 1000) / 1000,
      errorMs: Math.round(e.error * 1000),
      ...(e.reason === undefined ? {} : { reason: e.reason }),
    });
    const mark: CueMark = {
      key: ++this.#cueKey,
      verb: e.verb,
      args: e.args,
      at: e.at,
      status: e.status,
      ...(e.reason === undefined ? {} : { reason: e.reason }),
    };
    this.#set({ cues: [...this.#state.cues, mark] });
  }

  /** About ten times a second: the clock, and which word is being spoken. */
  #tick(): void {
    const engine = this.#engine;
    if (engine === null) return;
    const elapsed = Math.round(engine.time * 10) / 10;
    const patch: Partial<LessonState> = {};
    if (elapsed !== this.#state.elapsed) patch.elapsed = elapsed;
    const last = [...this.#state.lines].reverse().find((l) => l.role === 'assistant');
    let active: LessonState['active'] = null;
    if (last !== undefined && !last.final) {
      const word =
        this.#kind === 'omni' ? wordAt(this.#units, engine.time) : Math.max(0, splitWords(last.text).length - 1);
      if (word >= 0) active = { line: last.id, word };
    }
    const now = this.#state.active;
    if (active?.line !== now?.line || active?.word !== now?.word) patch.active = active;
    if (Object.keys(patch).length > 0) this.#set(patch);
  }

  async #onError(error: unknown): Promise<void> {
    if (!this.#alive) return;
    // A budget problem names whose limit is spent, so read the ledger as it is now.
    await refreshBudget(this.#opened?.sessionId);
    // The lesson may have ended while the ledger was read (a failed start reports its own problem).
    if (!this.#alive) return;
    const problem = describe(error, budgetStore.get().budget);
    // The console keeps what the page does not say, for whoever is debugging a lesson (no keys: errors never hold them).
    console.debug(
      'lesson error',
      (error as { code?: string }).code,
      statusOf(error),
      String((error as { cause?: { message?: string } }).cause?.message ?? '').slice(0, 200),
      problem?.kind ?? 'quiet',
    );
    if (problem === null) return;
    const now = this.#state.problem;
    if (now !== null && now.kind === problem.kind && now.title === problem.title) return;
    this.#set({ problem, busy: false });
  }

  #startProblem(error: unknown): Problem {
    if (error instanceof ApiError) {
      if (error.code === 'OMNI_STUDIO_NOT_CONFIGURED') {
        return {
          kind: 'start',
          title: 'This engine is not set up on the studio',
          body: 'The owner has not finished setting it up. Choose the other engine, or try again later.',
        };
      }
      if (error.code === 'OMNI_STUDIO_ENGINE') {
        return {
          kind: 'start',
          title: 'The hosted agent could not start the call',
          body: 'It refused or did not answer in time. Try again in a moment, or run the lesson with Omni’s own engine.',
        };
      }
      if (error.code === 'OMNI_STUDIO_BUDGET' || error.status === 402) {
        return { kind: 'budget', title: 'The budget is used up', body: 'There is not enough left to start a lesson.' };
      }
      if (error.status === 0) {
        return {
          kind: 'connection',
          title: 'The studio cannot be reached',
          body: 'Check your connection, then start the lesson again.',
        };
      }
    }
    const text = String((error as { message?: unknown } | undefined)?.message ?? '');
    if (/livekit|room|websocket|connect/i.test(text) || (error as { code?: string }).code === 'OMNI_LIVE_HOSTED') {
      return {
        kind: 'connection',
        title: 'Could not join the hosted agent',
        body: 'The call did not connect. Check your network and try again, or run the lesson with Omni’s own engine.',
      };
    }
    return {
      kind: 'start',
      title: 'The lesson did not start',
      body: 'Something went wrong while it was being prepared. Try again; if it keeps happening, tell the owner.',
    };
  }

  #onOffline = (): void => {
    this.#set({
      problem: {
        kind: 'connection',
        title: 'You are offline',
        body: 'The lesson cannot reach the studio. It carries on when your network is back.',
      },
    });
  };

  #onOnline = (): void => {
    if (this.#state.problem?.kind === 'connection') this.#set({ problem: null });
  };

  /** Send the viewer's words (typed, or the opening). */
  #ask(text: string, opening = false): void {
    const engine = this.#engine;
    if (engine === null || text.trim() === '') return;
    this.#lastAsk = text;
    this.#set({ busy: true });
    // The opening is the lesson's first turn; the transcript does not show it as something the viewer said.
    if (opening) this.#openingTurn = 1;
    engine.sendText(text).catch((error: unknown) => void this.#onError(error));
  }

  ask(text: string): void {
    if (this.#state.problem?.kind === 'budget') return;
    if (this.#state.problem?.kind === 'rate') this.#set({ problem: null });
    this.#ask(text.trim());
  }

  /** Send the last question again, after a problem. */
  retry(): void {
    this.#set({ problem: null });
    this.#ask(this.#lastAsk);
  }

  dismissProblem(): void {
    this.#set({ problem: null });
  }

  interrupt(): void {
    try {
      this.#engine?.interrupt();
    } catch {
      // Nothing was playing.
    }
  }

  /** Hold to talk. */
  pressTalk(): void {
    const opened = this.#opened;
    if (opened === null || this.#state.talking) return;
    const status = opened.mic.status();
    if (status !== 'ready') {
      if (status === 'blocked' || status === 'missing' || status === 'unsupported') {
        this.#set({ problem: micProblem(status) });
      }
      return;
    }
    if (opened.hosted !== null) void opened.hosted.setMicrophone(true).catch(() => undefined);
    else if (!opened.mic.press()) return;
    this.#set({ talking: true });
  }

  releaseTalk(): void {
    const opened = this.#opened;
    if (opened === null || !this.#state.talking) return;
    if (opened.hosted !== null) void opened.hosted.setMicrophone(false).catch(() => undefined);
    else opened.mic.release();
    this.#set({ talking: false });
  }

  async end(): Promise<void> {
    const turns = this.#state.turns;
    const topic = this.#state.topicId;
    await this.#teardown();
    this.#set({ ...INITIAL, ended: { turns, topic } });
  }

  /** Stop everything and let go of the microphone and the speakers. Safe to call twice. */
  async #teardown(): Promise<void> {
    this.#alive = false;
    clearInterval(this.#ticker);
    this.#ticker = undefined;
    removeEventListener('offline', this.#onOffline);
    removeEventListener('online', this.#onOnline);
    for (const off of this.#off.splice(0)) off();
    const opened = this.#opened;
    this.#opened = null;
    this.#engine = null;
    await opened?.close().catch(() => undefined);
    const ctx = this.#ctx;
    this.#ctx = null;
    await ctx?.close().catch(() => undefined);
    this.#units = [];
    this.#heard.clear();
    this.#openingTurn = null;
  }

  /** The page is leaving (another page, or the session ended). */
  dispose(): void {
    void this.#teardown();
  }
}
