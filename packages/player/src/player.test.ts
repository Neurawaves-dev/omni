import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { audioContextClock, manualClock } from './clock.ts';
import { PLAYER_ERRORS } from './errors.ts';
import { Player, type PlayerOptions, type PlayerTarget } from './player.ts';

/** A requestAnimationFrame that runs only when the test says an animation frame happened. */
function fakeFrames() {
  let next = 1;
  const queue = new Map<number, (ts: number) => void>();
  return {
    requestFrame: (cb: (ts: number) => void) => {
      const id = next++;
      queue.set(id, cb);
      return id;
    },
    cancelFrame: (id: number) => {
      queue.delete(id);
    },
    /** Run one animation frame. */
    frame() {
      const pending = [...queue.values()];
      queue.clear();
      for (const cb of pending) cb(0);
    },
    get pending() {
      return queue.size;
    },
  };
}

/** A 10 s, 30 fps target that records what it was asked to draw. */
function target(duration = 10, fps = 30): PlayerTarget & { frames: number[]; times: number[] } {
  const frames: number[] = [];
  const times: number[] = [];
  return {
    duration,
    fps: { num: fps, den: 1 },
    frameCount: Math.round(duration * fps),
    frames,
    times,
    drawFrame: (f) => frames.push(f),
    drawTime: (t) => times.push(t),
  };
}

function setup(options: PlayerOptions = {}, duration = 10) {
  const clock = manualClock(100);
  const raf = fakeFrames();
  const t = target(duration);
  const player = new Player(t, { clock, requestFrame: raf.requestFrame, cancelFrame: raf.cancelFrame, ...options });
  return { clock, raf, t, player };
}

describe('Player', () => {
  it('draws the first frame on the first animation frame, then idles while paused', () => {
    const { raf, t } = setup();
    expect(t.frames).toEqual([]);
    raf.frame();
    expect(t.frames).toEqual([0]);
    expect(raf.pending).toBe(0);
  });

  it('takes time from the clock at each animation frame, never from counting frames', () => {
    const { clock, raf, t, player } = setup();
    raf.frame();
    player.play();
    clock.advance(0.5);
    raf.frame();
    expect(t.frames.at(-1)).toBe(15);
    // A long stall with a single animation frame lands exactly where the clock says.
    clock.advance(1.0);
    raf.frame();
    expect(t.frames.at(-1)).toBe(45);
    // Animation frames with no clock movement draw nothing new.
    raf.frame();
    raf.frame();
    expect(t.frames.filter((f) => f === 45)).toHaveLength(1);
    expect(player.time).toBeCloseTo(1.5, 12);
  });

  it('pauses and resumes from the same time', () => {
    const { clock, raf, player } = setup();
    player.play();
    clock.advance(2);
    raf.frame();
    player.pause();
    clock.advance(5);
    raf.frame();
    expect(player.time).toBeCloseTo(2, 12);
    player.play();
    clock.advance(1);
    expect(player.time).toBeCloseTo(3, 12);
  });

  it('seeks while paused with one draw, and keeps playing after a seek while playing', () => {
    const { clock, raf, t, player } = setup();
    raf.frame();
    player.seek(4);
    expect(raf.pending).toBe(1);
    raf.frame();
    expect(t.frames.at(-1)).toBe(120);
    expect(raf.pending).toBe(0);
    player.play();
    clock.advance(1);
    player.seek(7);
    clock.advance(0.5);
    raf.frame();
    expect(t.frames.at(-1)).toBe(225);
    expect(player.playing).toBe(true);
  });

  it('plays at a rate, and changing the rate does not jump', () => {
    const { clock, raf, t, player } = setup({ rate: 2 });
    player.play();
    clock.advance(0.5);
    raf.frame();
    expect(t.frames.at(-1)).toBe(30);
    player.setRate(0.5);
    expect(player.time).toBeCloseTo(1, 12);
    clock.advance(1);
    raf.frame();
    expect(player.time).toBeCloseTo(1.5, 12);
  });

  it('loops the whole composition and a range, reporting each cycle', () => {
    const { clock, raf, player } = setup({ loop: true });
    const cycles: number[] = [];
    player.on('loop', (e) => cycles.push(e.cycle));
    player.play();
    clock.advance(10.5);
    raf.frame();
    expect(player.time).toBeCloseTo(0.5, 9);
    expect(cycles).toEqual([1]);
    player.setLoop({ start: 1, end: 2 });
    player.seek(0);
    clock.advance(2.25);
    raf.frame();
    expect(player.time).toBeCloseTo(1.25, 9);
    clock.advance(1);
    raf.frame();
    expect(player.time).toBeCloseTo(1.25, 9);
    expect(cycles.length).toBe(3);
  });

  it('stops at the end on the last frame, says so once, and restarts on play', () => {
    const { clock, raf, t, player } = setup({}, 2);
    let ended = 0;
    player.on('ended', () => ended++);
    player.play();
    clock.advance(5);
    raf.frame();
    expect(t.frames.at(-1)).toBe(59);
    expect(player.playing).toBe(false);
    expect(player.ended).toBe(true);
    expect(player.time).toBe(2);
    player.invalidate();
    raf.frame();
    expect(ended).toBe(1);
    expect(raf.pending).toBe(0);
    player.play();
    clock.advance(0.1);
    raf.frame();
    expect(t.frames.at(-1)).toBe(3);
  });

  it('scrubs: holds playback, draws the latest position once per animation frame, then resumes', () => {
    const { clock, raf, t, player } = setup();
    player.play();
    clock.advance(1);
    raf.frame();
    const drawn = t.frames.length;
    player.scrub(3);
    player.scrub(3.5);
    player.scrub(4);
    raf.frame();
    expect(t.frames.length).toBe(drawn + 1);
    expect(t.frames.at(-1)).toBe(120);
    expect(player.playing).toBe(false);
    clock.advance(2);
    expect(player.time).toBe(4);
    player.endScrub();
    expect(player.playing).toBe(true);
    clock.advance(1);
    raf.frame();
    expect(t.frames.at(-1)).toBe(150);
  });

  it('starts at a scheduled clock time, holding the start frame until then', () => {
    const { clock, raf, t, player } = setup();
    player.play({ from: 2, at: clock.now() + 0.5 });
    clock.advance(0.25);
    raf.frame();
    expect(t.frames.at(-1)).toBe(60);
    clock.advance(0.5);
    raf.frame();
    expect(player.time).toBeCloseTo(2.25, 12);
  });

  it('draws at the exact time with snap: "none"', () => {
    const { clock, raf, t, player } = setup({ snap: 'none' });
    player.play();
    clock.advance(0.0123);
    raf.frame();
    expect(t.times.at(-1)).toBeCloseTo(0.0123, 12);
    expect(t.frames).toEqual([]);
  });

  it('rejects bad options and use after dispose', () => {
    const { player } = setup();
    for (const bad of [
      () => player.seek(Number.NaN),
      () => player.setRate(0),
      () => player.setLoop({ start: 3, end: 2 }),
    ]) {
      expect(bad).toThrowError(expect.objectContaining({ code: 'OMNI_PLAYER_BAD_OPTIONS' }));
    }
    expect(() => new Player(target(), { clock: manualClock() })).toThrowError(
      expect.objectContaining({ code: 'OMNI_PLAYER_NO_ANIMATION_FRAME' }),
    );
    player.dispose();
    expect(() => player.play()).toThrowError(expect.objectContaining({ code: 'OMNI_PLAYER_DISPOSED' }));
    expect(Object.keys(PLAYER_ERRORS)).toHaveLength(4);
  });

  it('shows the frame the clock gives however animation frames fall (200 cases)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ dt: fc.double({ min: 0, max: 0.2, noNaN: true }), frames: fc.nat(3) }), {
          minLength: 1,
          maxLength: 40,
        }),
        fc.constantFrom(0.5, 1, 1.5, 2),
        (steps, rate) => {
          const { clock, raf, t, player } = setup({ rate, loop: false }, 100);
          player.play();
          for (const step of steps) {
            clock.advance(step.dt);
            for (let i = 0; i < step.frames; i++) raf.frame();
          }
          raf.frame();
          const expected = Math.min(2999, Math.floor((clock.now() - 100) * rate * 30 + 1e-9));
          expect(t.frames.at(-1)).toBe(expected);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('audioContextClock', () => {
  function fakeContext() {
    return {
      currentTime: 0,
      state: 'running',
      outputLatency: 0.02,
      stamp: { contextTime: 0, performanceTime: 0 },
      getOutputTimestamp() {
        return this.stamp;
      },
    };
  }

  it('follows the output timestamp, extrapolated to now, never past currentTime and never backwards', () => {
    const ctx = fakeContext();
    let wall = 10;
    const clock = audioContextClock(ctx, { wallSeconds: () => wall });
    ctx.currentTime = 1.01;
    ctx.stamp = { contextTime: 0.99, performanceTime: 9_995 };
    expect(clock.now()).toBeCloseTo(0.995, 9);
    wall = 10.1;
    expect(clock.now()).toBeCloseTo(1.01, 9);
    // A stale stamp would move back; the clock holds instead.
    ctx.stamp = { contextTime: 0.9, performanceTime: 10_100 };
    expect(clock.now()).toBeCloseTo(1.01, 9);
  });

  it('stands still while the context is suspended, and falls back to currentTime minus latency', () => {
    const ctx = fakeContext();
    const clock = audioContextClock(ctx, { wallSeconds: () => 50 });
    ctx.state = 'suspended';
    ctx.currentTime = 2;
    ctx.stamp = { contextTime: 1.98, performanceTime: 40_000 };
    expect(clock.now()).toBeCloseTo(1.98, 9);
    const plain = audioContextClock({ currentTime: 3, state: 'running', outputLatency: 0.05 });
    expect(plain.now()).toBeCloseTo(2.95, 9);
    expect(audioContextClock({ currentTime: 3, state: 'running' }, { mode: 'context' }).now()).toBe(3);
  });

  it('reads the output time as heard: before the device starts it is the context time of nothing played', () => {
    const ctx = fakeContext();
    const clock = audioContextClock(ctx, { wallSeconds: () => 10.7 });
    ctx.currentTime = 0.0107;
    ctx.stamp = { contextTime: 0.0001, performanceTime: 0 };
    expect(clock.now()).toBeCloseTo(0.0001, 9);
  });

  it('drives a player: visuals follow the audio clock', () => {
    const ctx = fakeContext();
    const clock = audioContextClock(ctx, { mode: 'context' });
    const raf = fakeFrames();
    const t = target();
    const player = new Player(t, { clock, requestFrame: raf.requestFrame, cancelFrame: raf.cancelFrame });
    ctx.currentTime = 0.5;
    player.play({ from: 0, at: 0.5 });
    ctx.currentTime = 1.5;
    raf.frame();
    expect(t.frames.at(-1)).toBe(30);
    ctx.state = 'suspended';
    raf.frame();
    expect(t.frames.at(-1)).toBe(30);
  });
});
