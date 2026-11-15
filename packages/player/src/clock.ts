/**
 * Clocks for the player: anything with now() in seconds that only moves
 * forward while time passes. The player reads the clock once per animation
 * frame and derives composition time from it, so playback follows the
 * clock (an AudioContext in live mode), never a count of frames drawn.
 * Reading a clock is playback timing; evaluation and drawing stay pure.
 */

export type Clock = {
  /** Seconds on this clock. */
  now(): number;
};

/** The page's monotonic clock (performance.now, in seconds). */
export function performanceClock(): Clock {
  return { now: () => performance.now() / 1000 };
}

/** A clock that moves only when told to, for tests and offline stepping. */
export type ManualClock = Clock & { set(seconds: number): void; advance(seconds: number): void };

export function manualClock(start = 0): ManualClock {
  let t = start;
  return {
    now: () => t,
    set(seconds) {
      t = seconds;
    },
    advance(seconds) {
      t += seconds;
    },
  };
}

/** The parts of an AudioContext the audio clock reads. */
export type AudioClockSource = {
  readonly currentTime: number;
  readonly state: string;
  readonly outputLatency?: number;
  readonly baseLatency?: number;
  getOutputTimestamp?(): { contextTime?: number; performanceTime?: number };
};

export type AudioClockOptions = {
  /**
   * "output" (default): the time of the sample the listener hears now, from
   * getOutputTimestamp, extrapolated to this moment with performance.now, so
   * video lines up with what is heard. "context": currentTime, the time of
   * the next block the context will render (ahead of the speakers by the
   * output latency).
   */
  mode?: 'output' | 'context';
  /** Default: performance.now() / 1000. */
  wallSeconds?: () => number;
};

/**
 * An AudioContext as a clock, so live mode can drive composition time from
 * the audio being heard. It never runs backwards, and it stands still while
 * the context is suspended or closed.
 */
export function audioContextClock(ctx: AudioClockSource, options: AudioClockOptions = {}): Clock {
  const mode = options.mode ?? 'output';
  const wall = options.wallSeconds ?? (() => performance.now() / 1000);
  let last = Number.NEGATIVE_INFINITY;
  return {
    now() {
      let t = ctx.currentTime;
      if (mode === 'output') {
        const stamp = ctx.getOutputTimestamp?.();
        if (stamp?.contextTime !== undefined && stamp.performanceTime !== undefined) {
          // Before the device starts playing, performanceTime is 0: nothing has been heard yet.
          t = stamp.contextTime;
          if (stamp.performanceTime > 0 && ctx.state === 'running') {
            t += Math.max(0, wall() - stamp.performanceTime / 1000);
          }
          // Extrapolation must not run ahead of what the context has rendered.
          t = Math.min(t, ctx.currentTime);
        } else {
          t = ctx.currentTime - (ctx.outputLatency ?? ctx.baseLatency ?? 0);
        }
      }
      if (t < last) t = last;
      last = t;
      return t;
    },
  };
}
