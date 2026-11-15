import { describe, expect, it } from 'vitest';
import { applyTimeOps, holdOp, loopOp, rampOp, rateOp, remapOp, shiftOp } from './ops.ts';

describe('time ops', () => {
  it('shift and rate', () => {
    expect(applyTimeOps([shiftOp(2), rateOp(3, '$')], 5)).toBe(9);
    expect(applyTimeOps([rateOp(-1, '$')], 2)).toBe(-2);
  });

  it('loop repeats, ping-pongs and stops after count', () => {
    const repeat = loopOp(2, 'repeat', undefined, '$');
    expect([0, 1, 2, 3.5, 10].map((x) => repeat.apply(x))).toEqual([0, 1, 0, 1.5, 0]);
    expect(repeat.apply(-1)).toBe(-1);
    const ping = loopOp(2, 'pingpong', 2, '$');
    expect([0.5, 2.5, 3.5, 4, 9].map((x) => ping.apply(x))).toEqual([0.5, 1.5, 0.5, 0, 0]);
    const once = loopOp(2, 'repeat', 1, '$');
    expect(once.apply(5)).toBe(2);
  });

  it('hold freezes time and then continues', () => {
    const hold = holdOp(1, 2, '$');
    expect([0.5, 1, 2, 2.99, 3, 4].map((x) => hold.apply(x))).toEqual([0.5, 1, 1, 1, 1, 2]);
  });

  it('ramp integrates a piecewise-linear speed exactly', () => {
    // Speed 1 until t = 1, then falls linearly to 0 at t = 3, then stays 0.
    const ramp = rampOp(
      [
        { at: 1, speed: 1 },
        { at: 3, speed: 0 },
      ],
      '$',
    );
    expect(ramp.apply(0)).toBe(0);
    expect(ramp.apply(1)).toBe(1);
    expect(ramp.apply(2)).toBeCloseTo(1 + 0.75, 12);
    expect(ramp.apply(3)).toBeCloseTo(2, 12);
    expect(ramp.apply(10)).toBeCloseTo(2, 12);
    expect(ramp.apply(-1)).toBe(-1);
    // A constant speed ramp is a rate.
    expect(rampOp([{ at: 0, speed: 2 }], '$').apply(1.5)).toBe(3);
  });

  it('remap follows a curve with easing', () => {
    const remap = remapOp([0, 2], [0, 4], [undefined, 'linear'], '$');
    expect(remap.apply(-1)).toBe(0);
    expect(remap.apply(1)).toBe(2);
    expect(remap.apply(5)).toBe(4);
  });

  it('rejects invalid ops', () => {
    expect(() => loopOp(0, 'repeat', undefined, '$')).toThrowError(
      expect.objectContaining({ code: 'OMNI_CORE_BAD_TIME' }),
    );
    expect(() => loopOp(1, 'repeat', 0, '$')).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_BAD_TIME' }));
    expect(() => holdOp(0, -1, '$')).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_BAD_TIME' }));
    expect(() => rampOp([], '$')).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_BAD_TIME' }));
    expect(() => rateOp(Number.NaN, '$')).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_BAD_TIME' }));
  });
});
