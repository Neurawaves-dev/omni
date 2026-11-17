/**
 * A hosted call on the platform's own model is metered by time: the studio holds its longest duration at the
 * per-minute price when the session is created, and settles by the real duration when the page ends it. On the local
 * Workers runtime against the mock platform: the hold, the refusal when a cap would be crossed (nothing is minted),
 * the release when the platform refuses, settling once, and the caps holding while calls are open.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LocalStudio } from '../scripts/local-runtime.ts';
import { callMicros } from '../src/engine/agent-meter.ts';
import { type Client, signedIn, start } from './client.ts';

/** $0.05 a minute and a 2-minute limit: a call holds 120 s, which is $0.10 (100,000 micro-dollars). */
const VARS = { STUDIO_HOSTED_USD_PER_MINUTE: '0.05', STUDIO_LIVE_MINUTES: '2' };

let studio: LocalStudio;
beforeAll(async () => {
  studio = await start({ vars: VARS });
});
afterAll(() => studio.dispose());

type Created = {
  id: string;
  budget: { spentUsd: number; capUsd: number };
  call?: { seconds: number; microsPerMinute: number };
};

const create = (client: Client, body: Record<string, unknown> = {}) =>
  client.request('POST', '/api/live/sessions', { engine: 'hosted', language: 'en', instructions: 'Teach.', ...body });

const rows = (userId: string) =>
  studio.db
    .prepare(
      'SELECT kind, status, reserved_micros, actual_micros, charge_micros, session_id, detail FROM budget_ledger WHERE user_id = ?1',
    )
    .bind(userId)
    .all<{
      kind: string;
      status: string;
      reserved_micros: number;
      actual_micros: number | null;
      charge_micros: number;
      session_id: string;
      detail: string;
    }>()
    .then((r) => r.results);

/** The body of the last minting request the mock platform got. */
const lastMint = (s: LocalStudio) => (s.engine.requests.at(-1) as { body: { maxDurationSeconds: number } }).body;

/** Pretend the call began `seconds` ago. */
const backdate = (id: string, seconds: number) =>
  studio.db
    .prepare('UPDATE live_sessions SET created_at = created_at - ?2 WHERE id = ?1')
    .bind(id, seconds * 1000)
    .run();

describe('a hosted call metered by time', () => {
  it('holds the call at its longest duration when it starts, and tells the page', async () => {
    const { client, id: userId } = await signedIn(studio, 'm1');
    const res = await create(client);
    expect(res.status, await res.clone().text()).toBe(201);
    const created = (await res.json()) as Created;
    expect(created.call).toEqual({ seconds: 120, microsPerMinute: 50_000 });
    expect(created.budget).toMatchObject({ spentUsd: 0.1, capUsd: 2 });
    expect(await rows(userId)).toEqual([
      {
        kind: 'agent',
        status: 'reserved',
        reserved_micros: 100_000,
        actual_micros: null,
        charge_micros: 100_000,
        session_id: created.id,
        detail: 'hosted call, up to 120 s',
      },
    ]);
    const session = await studio.db
      .prepare('SELECT engine_max_seconds, engine_rate_micros, ended_at FROM live_sessions WHERE id = ?1')
      .bind(created.id)
      .first();
    expect(session).toEqual({ engine_max_seconds: 120, engine_rate_micros: 50_000, ended_at: null });
    // The ledger shows it to the user and to the session, and the platform was asked for exactly that limit.
    const budget = (await (await client.request('GET', `/api/budget?session=${created.id}`)).json()) as {
      user: { spentUsd: number };
      session: { spentUsd: number };
    };
    expect(budget.user.spentUsd).toBe(0.1);
    expect(budget.session.spentUsd).toBe(0.1);
    expect(lastMint(studio).maxDurationSeconds).toBe(120);
  });

  it('settles by the real duration when the page ends the call, once', async () => {
    const { client, id: userId } = await signedIn(studio, 'm2');
    const created = (await (await create(client)).json()) as Created;
    await backdate(created.id, 45);
    const res = await client.request('POST', `/api/live/sessions/${created.id}/end`, {});
    expect(res.status).toBe(200);
    const ended = (await res.json()) as { id: string; ended: boolean; seconds: number; chargedUsd: number };
    expect(ended).toMatchObject({ id: created.id, ended: true });
    // 45 s plus the moments the test took.
    expect(ended.seconds).toBeGreaterThanOrEqual(45);
    expect(ended.seconds).toBeLessThanOrEqual(50);
    expect(ended.chargedUsd).toBe(callMicros(ended.seconds, 50_000) / 1e6);
    const [row] = await rows(userId);
    expect(row).toMatchObject({
      kind: 'agent',
      status: 'settled',
      actual_micros: callMicros(ended.seconds, 50_000),
      charge_micros: callMicros(ended.seconds, 50_000),
    });
    // A second end changes nothing and says the same.
    const again = await client.request('POST', `/api/live/sessions/${created.id}/end`, {});
    expect(await again.json()).toEqual({ id: created.id, ended: true, chargedUsd: ended.chargedUsd });
    expect(await rows(userId)).toHaveLength(1);
    expect((await rows(userId))[0]?.charge_micros).toBe(callMicros(ended.seconds, 50_000));
    // The spend shows in the user's budget, which gave back what the call did not use.
    const budget = (await (await client.request('GET', '/api/budget')).json()) as { user: { spentUsd: number } };
    expect(budget.user.spentUsd).toBe(ended.chargedUsd);
  });

  it('never charges for more than the limit, however long the page waited to say so', async () => {
    const { client, id: userId } = await signedIn(studio, 'm3');
    const created = (await (await create(client)).json()) as Created;
    await backdate(created.id, 3 * 3600);
    const ended = (await (await client.request('POST', `/api/live/sessions/${created.id}/end`, {})).json()) as {
      seconds: number;
      chargedUsd: number;
    };
    expect(ended).toEqual({ id: created.id, ended: true, seconds: 120, chargedUsd: 0.1 });
    expect((await rows(userId))[0]).toMatchObject({ status: 'settled', charge_micros: 100_000 });
  });

  it('charges nothing for a call that never began, and has nothing to settle for another kind of session', async () => {
    const { client, id: userId } = await signedIn(studio, 'm4');
    const created = (await (await create(client)).json()) as Created;
    // Ended in the same second it was made: at most the first second.
    const ended = (await (await client.request('POST', `/api/live/sessions/${created.id}/end`, {})).json()) as {
      seconds: number;
    };
    expect(ended.seconds).toBeLessThanOrEqual(2);
    expect((await rows(userId))[0]?.charge_micros).toBeLessThanOrEqual(callMicros(2, 50_000));
    const omni = (await (await client.request('POST', '/api/live/sessions', { title: 'Plain' })).json()) as Created;
    const res = await client.request('POST', `/api/live/sessions/${omni.id}/end`, {});
    expect(await res.json()).toEqual({ id: omni.id, ended: true });
    expect(await rows(userId)).toHaveLength(1);
  });

  it("lets only the call's own user end it, with the CSRF token", async () => {
    const a = await signedIn(studio, 'm5');
    const b = await signedIn(studio, 'm6');
    const created = (await (await create(a.client)).json()) as Created;
    for (const path of [
      `/api/live/sessions/${created.id}/end`,
      `/api/live/sessions/${'f'.repeat(32)}/end`,
      '/api/live/sessions/nope/end',
    ]) {
      const res = await b.client.request('POST', path, {});
      expect(res.status, path).toBe(404);
    }
    const noToken = await a.client.request(
      'POST',
      `/api/live/sessions/${created.id}/end`,
      {},
      { 'x-csrf-token': 'wrong' },
    );
    expect(noToken.status).toBe(403);
    expect((await rows(a.id))[0]?.status).toBe('reserved');
    expect(await rows(b.id)).toEqual([]);
  });

  it('refuses a call its budget cannot hold, before anything is minted', async () => {
    const { client, id: userId } = await signedIn(studio, 'm7', { capUsd: 0.05 });
    const minted = studio.engine.requests.length;
    const res = await create(client);
    expect(res.status).toBe(402);
    const error = ((await res.json()) as { error: { code: string; details: { scope: string; neededUsd: number } } })
      .error;
    expect(error).toMatchObject({ code: 'OMNI_STUDIO_BUDGET', details: { scope: 'user', neededUsd: 0.1 } });
    expect(studio.engine.requests).toHaveLength(minted);
    expect(await rows(userId)).toEqual([]);
    const sessions = await studio.db
      .prepare('SELECT COUNT(*) AS n FROM live_sessions WHERE user_id = ?1')
      .bind(userId)
      .first();
    expect(sessions).toEqual({ n: 0 });
  });

  it('gives the hold back when the platform refuses the call', async () => {
    const { client, id: userId } = await signedIn(studio, 'm8');
    studio.engine.next.push('refuse');
    const res = await create(client);
    expect(res.status).toBe(502);
    const held = await rows(userId);
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ kind: 'agent', status: 'settled', charge_micros: 0 });
    // Nothing is left against the budget, so the next call is made.
    const next = await create(client);
    expect(next.status).toBe(201);
  });

  it("keeps open calls inside the user's cap: the third call of three that fit is the last", async () => {
    const { client, id: userId } = await signedIn(studio, 'm9', { capUsd: 0.25 });
    expect((await create(client)).status).toBe(201);
    expect((await create(client)).status).toBe(201);
    const third = await create(client);
    expect(third.status).toBe(402);
    expect(((await third.json()) as { error: { details: { scope: string } } }).error.details.scope).toBe('user');
    expect((await rows(userId)).map((r) => r.charge_micros)).toEqual([100_000, 100_000]);
  });
});

describe('the caps with a hosted call open', () => {
  it('cuts the call to what the per-session cap pays for', async () => {
    const small = await start({ vars: { ...VARS, STUDIO_LIVE_MINUTES: '60', STUDIO_SESSION_CAP_USD: '0.12' } });
    try {
      const { client, id } = await signedIn(small, 'c1');
      const res = await create(client);
      expect(res.status).toBe(201);
      const created = (await res.json()) as Created;
      // 60 minutes were allowed, the $0.12 session cap pays for two.
      expect(created.call).toEqual({ seconds: 120, microsPerMinute: 50_000 });
      expect(lastMint(small).maxDurationSeconds).toBe(120);
      const [row] = await small.db
        .prepare('SELECT charge_micros FROM budget_ledger WHERE user_id = ?1')
        .bind(id)
        .all<{ charge_micros: number }>()
        .then((r) => r.results);
      expect(row?.charge_micros).toBe(100_000);
    } finally {
      await small.dispose();
    }
  });

  it('refuses a call that would cross the studio cap, and takes it again once the open call has ended', async () => {
    const tight = await start({ vars: { ...VARS, STUDIO_CAP_USD: '0.15' } });
    try {
      const a = await signedIn(tight, 'c2');
      const b = await signedIn(tight, 'c3');
      const first = (await (await create(a.client)).json()) as Created;
      const refused = await create(b.client);
      expect(refused.status).toBe(402);
      expect(((await refused.json()) as { error: { details: { scope: string } } }).error.details.scope).toBe('studio');
      // The first call ends at once: its hold becomes the few seconds it used.
      await a.client.request('POST', `/api/live/sessions/${first.id}/end`, {});
      expect((await create(b.client)).status).toBe(201);
    } finally {
      await tight.dispose();
    }
  });
});
