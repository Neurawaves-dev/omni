/**
 * The player: play, pause, seek, scrub, loop and playback rate over any
 * target that can draw a frame. On each animation frame it reads its clock
 * once and derives composition time from it,
 *
 *   t = anchor.t + (clock.now() - anchor.clock) * rate,
 *
 * then wraps t into the loop range or stops at the end. It never counts
 * frames, so dropped or doubled animation frames never shift time, and an
 * AudioContext clock (live mode) keeps visuals on the audio being heard.
 * Drawing happens only inside requestAnimationFrame, at most once per
 * animation frame, and only when the frame to show changed.
 */
import { type Clock, performanceClock } from './clock.ts';
import { playerError } from './errors.ts';

/** What the player drives: a renderer that shows frames (see rendererTarget). */
export type PlayerTarget = {
  /** Composition duration in seconds. */
  readonly duration: number;
  /** Output frame rate. */
  readonly fps: { readonly num: number; readonly den: number };
  readonly frameCount: number;
  /** Draw and show an output frame. */
  drawFrame(frame: number): void;
  /** Draw and show any time in seconds (needed for snap: "none"). */
  drawTime?(t: number): void;
};

export type LoopRange = { start: number; end: number };

export type PlayerOptions = {
  /** Where time comes from. Default: performanceClock(). Live mode passes audioContextClock(ctx). */
  clock?: Clock;
  /** Playback rate, above 0. Default 1. */
  rate?: number;
  /** true loops the whole composition; a range loops part of it. Default false. */
  loop?: boolean | LoopRange;
  /**
   * "frame" (default): show the output frame that covers t, the same pixels
   * an export has. "none": draw at t itself, for motion smoother than the
   * frame rate on fast displays.
   */
  snap?: 'frame' | 'none';
  /** Default: globalThis.requestAnimationFrame. */
  requestFrame?: (callback: (timestamp: number) => void) => number;
  /** Default: globalThis.cancelAnimationFrame. */
  cancelFrame?: (handle: number) => void;
};

export type PlayOptions = {
  /** Composition time to start from. Default: the current time (the loop start or 0 after the end). */
  from?: number;
  /**
   * Clock reading at which `from` plays, for example the AudioContext time an
   * audio source was scheduled to start. Until then time holds at `from`.
   * Default: now.
   */
  at?: number;
};

export type DrawEvent = { t: number; frame: number };

export type PlayerEvents = {
  play: undefined;
  pause: undefined;
  seek: { t: number };
  ended: undefined;
  loop: { cycle: number };
  ratechange: { rate: number };
  draw: DrawEvent;
};

type Listener<K extends keyof PlayerEvents> = (event: PlayerEvents[K]) => void;

const finite = (name: string, value: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw playerError('OMNI_PLAYER_BAD_OPTIONS', `${name} must be a finite number, got ${String(value)}.`);
  }
  return value;
};

export class Player {
  readonly target: PlayerTarget;
  readonly snap: 'frame' | 'none';
  #clock: Clock;
  #rate = 1;
  #loop: LoopRange | null = null;
  #playing = false;
  #scrubbing = false;
  #resumeAfterScrub = false;
  #ended = false;
  /** Composition time `t` at clock reading `clock`. */
  #anchor = { t: 0, clock: 0 };
  #cycle = 0;
  #dirty = true;
  #lastFrame = -1;
  #lastTime = Number.NaN;
  #handle: number | null = null;
  #disposed = false;
  readonly #request: (callback: (timestamp: number) => void) => number;
  readonly #cancel: (handle: number) => void;
  readonly #listeners = new Map<keyof PlayerEvents, Set<Listener<keyof PlayerEvents>>>();

  constructor(target: PlayerTarget, options: PlayerOptions = {}) {
    this.target = target;
    this.snap = options.snap ?? 'frame';
    if (this.snap === 'none' && target.drawTime === undefined) {
      throw playerError('OMNI_PLAYER_BAD_OPTIONS', 'snap: "none" needs a target with drawTime(t).');
    }
    const g = globalThis as {
      requestAnimationFrame?: (cb: (ts: number) => void) => number;
      cancelAnimationFrame?: (h: number) => void;
    };
    const request = options.requestFrame ?? g.requestAnimationFrame?.bind(globalThis);
    const cancel = options.cancelFrame ?? g.cancelAnimationFrame?.bind(globalThis);
    if (request === undefined || cancel === undefined) {
      throw playerError('OMNI_PLAYER_NO_ANIMATION_FRAME', 'requestAnimationFrame is not available here.');
    }
    this.#request = request;
    this.#cancel = cancel;
    this.#clock = options.clock ?? performanceClock();
    this.#anchor = { t: 0, clock: this.#clock.now() };
    if (options.rate !== undefined) this.#setRate(options.rate);
    if (options.loop !== undefined) this.setLoop(options.loop);
    this.#schedule();
  }

  get duration(): number {
    return this.target.duration;
  }

  get playing(): boolean {
    return this.#playing;
  }

  get scrubbing(): boolean {
    return this.#scrubbing;
  }

  /** True after playback reached the end with no loop, until the next play or seek. */
  get ended(): boolean {
    return this.#ended;
  }

  get rate(): number {
    return this.#rate;
  }

  get loop(): LoopRange | null {
    return this.#loop === null ? null : { ...this.#loop };
  }

  get clock(): Clock {
    return this.#clock;
  }

  /** Composition time now, in seconds: from the clock while playing, else where playback stopped. */
  get time(): number {
    return this.#resolve(this.#clock.now()).t;
  }

  /** The output frame that shows the current time. */
  get frame(): number {
    return this.frameAt(this.time);
  }

  /** The output frame that covers time t. */
  frameAt(t: number): number {
    const { num, den } = this.target.fps;
    const f = Math.floor((t * num) / den + 1e-9);
    return Math.min(this.target.frameCount - 1, Math.max(0, f));
  }

  play(options: PlayOptions = {}): void {
    this.#alive();
    const now = this.#clock.now();
    let from = options.from === undefined ? this.#resolve(now).t : this.#clampTime(finite('from', options.from));
    if (options.from === undefined && (this.#ended || from >= this.duration)) from = this.#loop?.start ?? 0;
    const at = options.at === undefined ? now : finite('at', options.at);
    this.#anchor = { t: from, clock: at };
    this.#cycle = 0;
    this.#ended = false;
    this.#scrubbing = false;
    this.#resumeAfterScrub = false;
    const was = this.#playing;
    this.#playing = true;
    this.#dirty = true;
    this.#schedule();
    if (!was) this.#emit('play', undefined);
  }

  pause(): void {
    this.#alive();
    if (!this.#playing) return;
    this.#freeze();
    this.#playing = false;
    this.#schedule();
    this.#emit('pause', undefined);
  }

  toggle(): void {
    if (this.#playing) this.pause();
    else this.play();
  }

  /** Jump to time t (seconds). Playback continues from there if it was playing. */
  seek(t: number): void {
    this.#alive();
    const to = this.#clampTime(finite('t', t));
    this.#anchor = { t: to, clock: this.#clock.now() };
    this.#cycle = 0;
    this.#ended = false;
    this.#dirty = true;
    this.#schedule();
    this.#emit('seek', { t: to });
  }

  /** Jump to the start of an output frame. */
  seekFrame(frame: number): void {
    const { num, den } = this.target.fps;
    this.seek((finite('frame', frame) * den) / num);
  }

  /**
   * Move to time t while the user drags a scrubber: playback holds, the
   * latest position draws once per animation frame, and endScrub() resumes
   * playback if it was playing.
   */
  scrub(t: number): void {
    this.#alive();
    if (!this.#scrubbing) {
      this.#scrubbing = true;
      this.#resumeAfterScrub = this.#playing;
      if (this.#playing) {
        this.#freeze();
        this.#playing = false;
      }
    }
    this.seek(t);
  }

  endScrub(): void {
    this.#alive();
    if (!this.#scrubbing) return;
    this.#scrubbing = false;
    const resume = this.#resumeAfterScrub;
    this.#resumeAfterScrub = false;
    if (resume) {
      this.#anchor = { t: this.#anchor.t, clock: this.#clock.now() };
      this.#playing = true;
    }
    this.#schedule();
  }

  setRate(rate: number): void {
    this.#alive();
    this.#setRate(rate);
    this.#emit('ratechange', { rate: this.#rate });
  }

  /** Loop the whole composition (true), a range, or nothing (false or null). */
  setLoop(loop: boolean | LoopRange | null): void {
    this.#alive();
    if (loop === false || loop === null) {
      this.#loop = null;
      return;
    }
    const range = loop === true ? { start: 0, end: this.duration } : loop;
    const start = finite('loop.start', range.start);
    const end = finite('loop.end', range.end);
    if (!(start >= 0 && end <= this.duration + 1e-9 && start < end)) {
      throw playerError(
        'OMNI_PLAYER_BAD_OPTIONS',
        `The loop range ${start}-${end} must satisfy 0 <= start < end <= ${this.duration}.`,
      );
    }
    this.#freeze();
    this.#loop = { start, end: Math.min(end, this.duration) };
  }

  /** Change where time comes from, keeping the current position. */
  setClock(clock: Clock): void {
    this.#alive();
    const t = this.#resolve(this.#clock.now()).t;
    this.#clock = clock;
    this.#anchor = { t, clock: clock.now() };
    this.#cycle = 0;
  }

  /** Draw on the next animation frame even if the frame to show did not change (after the content changed). */
  invalidate(): void {
    this.#alive();
    this.#dirty = true;
    this.#schedule();
  }

  on<K extends keyof PlayerEvents>(event: K, listener: Listener<K>): () => void {
    let set = this.#listeners.get(event);
    if (set === undefined) {
      set = new Set();
      this.#listeners.set(event, set);
    }
    set.add(listener as Listener<keyof PlayerEvents>);
    return () => set.delete(listener as Listener<keyof PlayerEvents>);
  }

  /** Stop drawing and drop listeners. The target is not disposed (its owner does that). */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    if (this.#handle !== null) this.#cancel(this.#handle);
    this.#handle = null;
    this.#playing = false;
    this.#listeners.clear();
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  #setRate(rate: number): void {
    finite('rate', rate);
    if (!(rate > 0)) throw playerError('OMNI_PLAYER_BAD_OPTIONS', `The rate must be above 0, got ${rate}.`);
    this.#freeze();
    this.#rate = rate;
  }

  /** Re-anchor at the current position, so a change of rate, loop or clock does not jump. */
  #freeze(): void {
    const now = this.#clock.now();
    const { t } = this.#resolve(now);
    this.#anchor = { t, clock: now };
    this.#cycle = 0;
  }

  #clampTime(t: number): number {
    return Math.min(this.duration, Math.max(0, t));
  }

  /** Time at a clock reading: unwrapped, then wrapped into the loop or stopped at the end. */
  #resolve(now: number): { t: number; cycle: number; ended: boolean } {
    if (!this.#playing) return { t: this.#anchor.t, cycle: this.#cycle, ended: this.#ended };
    const raw = this.#anchor.t + Math.max(0, now - this.#anchor.clock) * this.#rate;
    const loop = this.#loop;
    if (loop !== null && raw >= loop.end) {
      const length = loop.end - loop.start;
      const cycle = Math.floor((raw - loop.start) / length);
      return { t: loop.start + (raw - loop.start - cycle * length), cycle, ended: false };
    }
    if (raw >= this.duration) return { t: this.duration, cycle: 0, ended: true };
    return { t: raw, cycle: 0, ended: false };
  }

  #schedule(): void {
    if (this.#disposed || this.#handle !== null) return;
    if (!this.#playing && !this.#dirty) return;
    this.#handle = this.#request(() => this.#tick());
  }

  #tick(): void {
    this.#handle = null;
    if (this.#disposed) return;
    const state = this.#resolve(this.#clock.now());
    if (this.#playing && state.cycle > this.#cycle) {
      this.#cycle = state.cycle;
      this.#emit('loop', { cycle: state.cycle });
    }
    let justEnded = false;
    if (this.#playing && state.ended) {
      this.#anchor = { t: state.t, clock: this.#clock.now() };
      this.#playing = false;
      this.#ended = true;
      justEnded = true;
    }
    this.#draw(state.t);
    if (justEnded) this.#emit('ended', undefined);
    this.#schedule();
  }

  #draw(t: number): void {
    const frame = this.frameAt(t);
    if (this.snap === 'frame') {
      if (!this.#dirty && frame === this.#lastFrame) return;
      this.target.drawFrame(frame);
    } else {
      if (!this.#dirty && t === this.#lastTime) return;
      this.target.drawTime?.(t);
    }
    this.#dirty = false;
    this.#lastFrame = frame;
    this.#lastTime = t;
    this.#emit('draw', { t, frame });
  }

  #emit<K extends keyof PlayerEvents>(event: K, payload: PlayerEvents[K]): void {
    for (const listener of this.#listeners.get(event) ?? []) (listener as Listener<K>)(payload);
  }

  #alive(): void {
    if (this.#disposed) throw playerError('OMNI_PLAYER_DISPOSED', 'This player was disposed.');
  }
}
