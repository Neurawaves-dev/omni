/** What a lesson says when something goes wrong: every case reads the wrapped error the way the engines produce it. */
import { describe, expect, it } from 'vitest';
import { describe as explain, isNetworkError, micProblem, statusOf } from '../browser/live/problems.ts';
import type { Budget } from '../browser/session.ts';

/** An OmniError-shaped error that wraps another, as the engines do. */
const wrap = (code: string, cause: unknown, details?: Record<string, unknown>) => ({
  code,
  message: 'wrapped',
  details,
  cause,
});
const http = (status: number) => ({ code: 'OMNI_LLM_PROVIDER', message: `HTTP ${status}`, details: { status } });
const scope = (spentUsd: number, capUsd: number) => ({
  spentUsd,
  capUsd,
  remainingUsd: Math.max(0, capUsd - spentUsd),
});
const budget = (over: Partial<Budget> = {}): Budget => ({ studio: scope(1, 50), user: scope(1, 10), ...over });

describe('statusOf and isNetworkError', () => {
  it('reads the HTTP status through the wrapping', () => {
    expect(statusOf(wrap('OMNI_LIVE_MODEL', http(402)))).toBe(402);
    expect(statusOf(wrap('OMNI_LIVE_SPEECH', undefined, { status: 429 }))).toBe(429);
    expect(statusOf(wrap('OMNI_LIVE_MODEL', new Error('plain')))).toBeUndefined();
  });

  it('recognises a network failure by its type and by the speech client’s words', () => {
    expect(isNetworkError(wrap('OMNI_LIVE_MODEL', new TypeError('Failed to fetch')))).toBe(true);
    expect(isNetworkError(wrap('OMNI_LIVE_SPEECH', undefined, { status: 0 }))).toBe(true);
    expect(isNetworkError({ code: 'X', message: 'Could not reach the speech endpoint /api/voice.' })).toBe(true);
    expect(isNetworkError(wrap('OMNI_LIVE_MODEL', http(500)))).toBe(false);
  });
});

describe('describe', () => {
  it('says whose budget is spent, from the ledger the page last read', () => {
    const err = wrap('OMNI_LIVE_MODEL', http(402));
    expect(explain(err, budget({ user: scope(10, 10) }))?.body).toContain('Your limit of $10.00 is spent');
    expect(explain(err, budget({ studio: scope(50, 50) }))?.body).toContain('studio’s total budget'.replace('’', "'"));
    expect(explain(err, budget({ session: { id: 's', ...scope(2, 2) } }))?.body).toContain(
      'This lesson reached its own limit of $2.00',
    );
    expect(explain(err, null)).toMatchObject({ kind: 'budget', title: 'The budget is used up' });
    expect(explain(err, null)?.retry).toBeUndefined();
  });

  it('says so when nothing is spent yet but the next turn would not fit', () => {
    const err = wrap('OMNI_LIVE_MODEL', http(402));
    const tiny = explain(err, budget({ user: scope(0, 0.0002) }));
    expect(tiny).toMatchObject({ kind: 'budget', title: 'Not enough budget for another turn' });
    expect(tiny?.body).toContain('cost more than the $0.0002 you have left');
    expect(explain(err, budget())?.title).toBe('Not enough budget for another turn');
  });

  it('asks to slow down on a rate limit and offers a retry', () => {
    expect(explain(wrap('OMNI_LIVE_SPEECH', undefined, { status: 429 }), null)).toMatchObject({
      kind: 'rate',
      retry: true,
    });
  });

  it('names a voice that is not set up', () => {
    expect(explain(wrap('OMNI_LIVE_SPEECH', undefined, { status: 503 }), null)?.kind).toBe('unavailable');
  });

  it('reports a dropped connection, for the model, the voice and the hosted call', () => {
    expect(explain(wrap('OMNI_LIVE_MODEL', new TypeError('Failed to fetch')), null)).toMatchObject({
      kind: 'connection',
      retry: true,
    });
    expect(explain({ code: 'OMNI_LIVE_HOSTED', message: 'The call ended.' }, null)?.kind).toBe('connection');
  });

  it('stays quiet about one bad cue or picture, and about an ended session', () => {
    for (const code of ['OMNI_LIVE_CUE', 'OMNI_LIVE_ASSET', 'OMNI_LIVE_SCENE', 'OMNI_LIVE_TOOL']) {
      expect(explain({ code, message: 'x' }, null), code).toBeNull();
    }
    expect(explain(wrap('OMNI_LIVE_MODEL', http(401)), null)).toBeNull();
    expect(
      explain({ code: 'OMNI_LIVE_SPEECH', message: 'The guard blocked a sentence, so it is not spoken: x' }, null),
    ).toBeNull();
  });

  it('falls back to a retryable "reply did not finish"', () => {
    expect(explain(wrap('OMNI_LIVE_MODEL', http(500)), null)).toMatchObject({
      kind: 'turn',
      title: 'That reply did not finish',
      retry: true,
    });
  });

  it('explains each microphone problem and points to typing', () => {
    for (const status of ['blocked', 'missing', 'unsupported'] as const) {
      const p = micProblem(status);
      expect(p.kind).toBe('mic');
      expect(p.body).toMatch(/type/i);
    }
    expect(micProblem('blocked').body).toContain('reload');
  });
});
