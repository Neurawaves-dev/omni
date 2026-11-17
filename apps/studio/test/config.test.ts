/** readConfig: the hosted platform's per-minute price, and no default model. */
import { describe, expect, it } from 'vitest';
import { HOSTED_LAUNCH_ENDS, readConfig } from '../src/config.ts';
import { callCost, callMicros, callSeconds, callTerms } from '../src/engine/agent-meter.ts';

const DAY = 86_400_000;

describe('readConfig', () => {
  it("sets no model by default: live lessons run on the hosted platform, Omni's own engine needs STUDIO_MODELS", () => {
    expect(readConfig({}).models).toEqual([]);
    expect(readConfig({ STUDIO_MODELS: 'a/b, c/d' }).models).toEqual(['a/b', 'c/d']);
    expect(readConfig({ STUDIO_MODELS: '  ' }).models).toEqual([]);
  });

  it('prices a hosted minute at $0.035 through 2026-12-31 and $0.07 from 2027-01-01, unless the config says', () => {
    expect(HOSTED_LAUNCH_ENDS).toBe(Date.UTC(2027, 0, 1));
    const at = (now: number, vars = {}) => readConfig(vars, now).hostedMicrosPerMinute;
    expect(at(Date.UTC(2026, 10, 17))).toBe(35_000);
    expect(at(Date.UTC(2026, 11, 31, 23, 59, 59, 999))).toBe(35_000);
    expect(at(HOSTED_LAUNCH_ENDS)).toBe(70_000);
    expect(at(HOSTED_LAUNCH_ENDS + 400 * DAY)).toBe(70_000);
    // The variable wins on any day, and a bad value is refused.
    expect(at(Date.UTC(2026, 10, 17), { STUDIO_HOSTED_USD_PER_MINUTE: '0.05' })).toBe(50_000);
    expect(at(HOSTED_LAUNCH_ENDS, { STUDIO_HOSTED_USD_PER_MINUTE: '0.035' })).toBe(35_000);
    expect(() => readConfig({ STUDIO_HOSTED_USD_PER_MINUTE: 'free' })).toThrow(/STUDIO_HOSTED_USD_PER_MINUTE/);
    expect(() => readConfig({ STUDIO_HOSTED_USD_PER_MINUTE: '0' })).toThrow(/positive/);
  });
});

describe('the terms of a hosted call', () => {
  const base = { liveMs: 60 * 60_000, sessionCapMicros: 2_000_000, hostedMicrosPerMinute: 35_000 };

  it('holds the longest call the session limit and the per-session cap allow, in whole minutes', () => {
    // 60 minutes at $0.035 would be $2.10: the cap pays for 57.
    expect(callTerms(base)).toEqual({ seconds: 57 * 60, rateMicros: 35_000, reserveMicros: 1_995_000 });
    expect(callTerms({ ...base, hostedMicrosPerMinute: 70_000 })).toMatchObject({ seconds: 28 * 60 });
    expect(callTerms({ ...base, liveMs: 2 * 60_000 })).toEqual({
      seconds: 120,
      rateMicros: 35_000,
      reserveMicros: 70_000,
    });
    // At least a minute, so a cap that cannot pay for one is refused by the ledger, not rounded to nothing.
    expect(callTerms({ ...base, sessionCapMicros: 10_000 })).toMatchObject({ seconds: 60, reserveMicros: 35_000 });
  });

  it('never holds more than the per-session cap when the cap pays for a minute', () => {
    for (const rate of [35_000, 50_000, 70_000, 123_457]) {
      for (const cap of [200_000, 1_000_000, 2_000_000, 7_654_321]) {
        const t = callTerms({ liveMs: 90 * 60_000, sessionCapMicros: cap, hostedMicrosPerMinute: rate });
        expect(t.seconds % 60).toBe(0);
        expect(t.seconds).toBeLessThanOrEqual(3600);
        if (cap >= rate) expect(t.reserveMicros).toBeLessThanOrEqual(cap);
      }
    }
  });

  it('settles by whole seconds, rounded up, never past the limit', () => {
    const terms = { seconds: 120, rateMicros: 50_000 };
    expect(callCost(terms, 1_000, 1_000)).toEqual({ seconds: 0, micros: 0 });
    expect(callCost(terms, 1_000, 1_001)).toEqual({ seconds: 1, micros: callMicros(1, 50_000) });
    expect(callCost(terms, 0, 45_000)).toEqual({ seconds: 45, micros: 37_500 });
    expect(callCost(terms, 0, 45_001)).toEqual({ seconds: 46, micros: 38_334 });
    expect(callCost(terms, 0, 10 * 3600_000)).toEqual({ seconds: 120, micros: 100_000 });
    expect(callCost(terms, 5_000, 1_000).seconds).toBe(0);
  });

  it('limits a call to whole minutes between 1 and 60', () => {
    expect(callSeconds(2 * 60_000)).toBe(120);
    expect(callSeconds(90_000)).toBe(60);
    expect(callSeconds(30_000)).toBe(60);
    expect(callSeconds(60 * 60_000)).toBe(3600);
    expect(callSeconds(600 * 60_000)).toBe(3600);
  });
});
