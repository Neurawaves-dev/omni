/**
 * Timers and test clocks. The engine never reads the wall clock: session
 * time comes from the audio clock, and waits go through injected timers, so
 * tests replace both with fakeTime() and run a whole lesson in microseconds,
 * deterministically.
 */
import type { Clock } from '@omni/player';

export type TimerHandle = number;

export type Timers = {
  setTimeout(fn: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
};

/** The page's own timers. */
export const realTimers: Timers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms) as unknown as TimerHandle,
  clearTimeout: (handle) => globalThis.clearTimeout(handle as unknown as Parameters<typeof clearTimeout>[0]),
};

export type FakeTime = {
  readonly clock: Clock;
  readonly timers: Timers;
  /** Seconds now. */
  now(): number;
  /**
   * Move time forward, running every timer that falls due on the way, in time
   * order, and letting promises settle after each one.
   */
  advance(seconds: number): Promise<void>;
  /** Let pending promises settle without moving time. */
  settle(): Promise<void>;
  /** Timers waiting. */
  readonly pending: number;
};

/** One macrotask: every microtask queued before it has run. */
const tick = () => new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));

/** A clock and timers that move only when told. */
export function fakeTime(start = 0): FakeTime {
  let t = start;
  let next = 1;
  const queue = new Map<number, { due: number; fn: () => void; seq: number }>();
  const settle = async () => {
    for (let i = 0; i < 4; i++) await tick();
  };
  return {
    clock: { now: () => t },
    timers: {
      setTimeout(fn, ms) {
        const id = next++;
        queue.set(id, { due: t + Math.max(0, ms) / 1000, fn, seq: id });
        return id;
      },
      clearTimeout(handle) {
        queue.delete(handle);
      },
    },
    now: () => t,
    async advance(seconds) {
      const end = t + Math.max(0, seconds);
      await settle();
      for (;;) {
        let first: [number, { due: number; fn: () => void; seq: number }] | undefined;
        for (const entry of queue) {
          if (entry[1].due > end + 1e-12) continue;
          if (
            first === undefined ||
            entry[1].due < first[1].due ||
            (entry[1].due === first[1].due && entry[1].seq < first[1].seq)
          ) {
            first = entry;
          }
        }
        if (first === undefined) break;
        queue.delete(first[0]);
        t = Math.max(t, first[1].due);
        first[1].fn();
        await settle();
      }
      t = end;
      await settle();
    },
    settle,
    get pending() {
      return queue.size;
    },
  };
}
