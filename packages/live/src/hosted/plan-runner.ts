/**
 * Runs a lesson plan beside the hosted engine (T21d): feeds the agent's heard
 * transcript to the tracker, lets a word wait a moment for the next one, and
 * moves the lesson between steps for the `goto_step` tool.
 *
 * The platform runs a tool as soon as its model writes the call, and the
 * transcript is paced to playback, so the call and the words it belongs to do
 * not arrive together. A real lesson showed both orders: the model wrote its
 * `goto_step` before the sentences of the step it was moving to (the first
 * words came 0.1 to 1.4 s later, after a model round trip and the voice's first
 * audio), and in the middle of a reply, while the sentence before it was still
 * being spoken. Moving the board at once would show the rest of a step before its
 * words were said. So the move waits until the reply is over: the open transcript
 * segment has closed, and the agent is neither speaking nor thinking (a reply is
 * on its way). With no agent state to go by, a short grace waits for a segment
 * that may be about to begin. After a longer wait the board moves anyway. The
 * tool's own answer does not wait. Browser-safe.
 */
import type { TimerHandle, Timers } from '../time.ts';
import { forLanguage, type LessonPlan, type PlanFire, PlanTracker } from './plan.ts';

export type LessonOptions = {
  plan: LessonPlan;
  /** Milliseconds the last word waits for another before it counts as heard. Default 120. */
  settleMs?: number;
  /** Milliseconds a `goto_step` waits for a transcript segment that may be about to begin, when none is open and the agent is neither speaking nor thinking. Default 700. */
  stepGraceMs?: number;
  /** The longest a `goto_step` waits for the narration before the board moves anyway, in milliseconds. Default 8000. */
  stepMaxWaitMs?: number;
  /** Called when the lesson is in another step. */
  onStep?: (step: StepInfo) => void;
};

export type StepInfo = {
  /** Index of the step; the number of steps once the lesson has ended. */
  index: number;
  /** 1-based number, and how many steps there are. */
  number: number;
  of: number;
  id: string;
  title: string;
};

/** What the `goto_step` tool answers. */
export type GotoResult = { step: number; of: number; id: string | null; title: string | null; ended: boolean };

export type PlanRunnerOptions = {
  lesson: LessonOptions;
  lang: string;
  timers: Timers;
  /** Session seconds now. */
  time: () => number;
  /** Show a visual: run its cues. */
  fire: (fire: PlanFire) => void;
};

export class PlanRunner {
  readonly tracker: PlanTracker;
  readonly #o: PlanRunnerOptions;
  readonly #open = new Set<string>();
  /** The agent is speaking, or thinking: a reply is being spoken or is on its way. */
  #replying = false;
  #pending: number[] = [];
  #settle: TimerHandle | null = null;
  #grace: TimerHandle | null = null;
  #max: TimerHandle | null = null;
  #announced = -1;
  #disposed = false;

  constructor(options: PlanRunnerOptions) {
    this.#o = options;
    this.tracker = new PlanTracker(options.lesson.plan, options.lang);
  }

  /** The current step, for the page. */
  info(): StepInfo {
    const plan = this.tracker.plan;
    const index = this.tracker.step;
    const step = plan.steps[index];
    return {
      index,
      number: Math.min(index + 1, plan.steps.length),
      of: plan.steps.length,
      id: step?.id ?? 'end',
      title: step === undefined ? '' : (forLanguage(step.title, this.#o.lang) ?? step.id),
    };
  }

  /** A transcript segment of the agent began (or began again). */
  opened(id: string): void {
    this.#open.add(id);
    this.#clearGrace();
  }

  /** Agent transcript text arrived. */
  hear(text: string): void {
    this.#show(this.tracker.hear(text, this.#o.time()));
    this.#armSettle();
  }

  /** A transcript segment closed: its last word counts, and a move that waited for it can happen. */
  closed(id: string): void {
    this.#open.delete(id);
    this.#clearSettle();
    this.#show(this.tracker.settle());
    this.#poke();
  }

  /** The agent's state changed: `replying` when it is speaking or thinking. */
  state(replying: boolean): void {
    this.#replying = replying;
    this.#poke();
  }

  /** The `goto_step` tool: check the step now, answer at once, and move the board when the narration has caught up. */
  goto(step: string | number): GotoResult {
    const target = this.tracker.resolve(step);
    const plan = this.tracker.plan;
    if (target > this.tracker.step) {
      this.#pending.push(target);
      this.#clearSettle();
      this.#poke(true);
    }
    const s = plan.steps[target];
    return {
      step: Math.min(target + 1, plan.steps.length),
      of: plan.steps.length,
      id: s?.id ?? null,
      title: s === undefined ? null : (forLanguage(s.title, this.#o.lang) ?? s.id),
      ended: target >= plan.steps.length,
    };
  }

  /** The call ended: the board is completed. */
  end(): void {
    this.#pending = [];
    this.#show(this.tracker.end(this.#o.time()));
    this.#clearAll();
  }

  dispose(): void {
    this.#disposed = true;
    this.#clearAll();
  }

  get #busy(): boolean {
    return this.#open.size > 0 || this.#replying;
  }

  /** Move the board when nothing is being said; else wait for what is. `requested`: a call just came in. */
  #poke(requested = false): void {
    if (this.#pending.length === 0 || this.#disposed) return;
    if (this.#busy) {
      this.#clearGrace();
      this.#armMax();
      return;
    }
    // Nothing is open. A call that just came in waits a moment for a segment that may be about to begin; one that
    // waited for a segment to close moves at once.
    if (requested) {
      this.#clearGrace();
      this.#armMax();
      this.#grace = this.#o.timers.setTimeout(() => {
        this.#grace = null;
        if (!this.#busy) this.#apply();
      }, this.#o.lesson.stepGraceMs ?? 700);
      return;
    }
    this.#apply();
  }

  #apply(): void {
    const targets = this.#pending.splice(0);
    this.#clearGrace();
    this.#clearMax();
    const at = this.#o.time();
    for (const target of targets) this.#show(this.tracker.goto(target, at));
    this.#announce();
  }

  #show(fires: PlanFire[]): void {
    for (const fire of fires) this.#o.fire(fire);
    this.#announce();
  }

  #announce(): void {
    const info = this.info();
    if (info.index === this.#announced) return;
    this.#announced = info.index;
    this.#o.lesson.onStep?.(info);
  }

  #armSettle(): void {
    this.#clearSettle();
    this.#settle = this.#o.timers.setTimeout(() => {
      this.#settle = null;
      this.#show(this.tracker.settle());
    }, this.#o.lesson.settleMs ?? 120);
  }

  #armMax(): void {
    if (this.#max !== null) return;
    this.#max = this.#o.timers.setTimeout(() => {
      this.#max = null;
      if (this.#pending.length > 0) this.#apply();
    }, this.#o.lesson.stepMaxWaitMs ?? 8000);
  }

  #clearSettle(): void {
    if (this.#settle !== null) this.#o.timers.clearTimeout(this.#settle);
    this.#settle = null;
  }

  #clearGrace(): void {
    if (this.#grace !== null) this.#o.timers.clearTimeout(this.#grace);
    this.#grace = null;
  }

  #clearMax(): void {
    if (this.#max !== null) this.#o.timers.clearTimeout(this.#max);
    this.#max = null;
  }

  #clearAll(): void {
    this.#clearSettle();
    this.#clearGrace();
    this.#clearMax();
  }
}
