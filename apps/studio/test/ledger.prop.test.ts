/**
 * P10 (R22.2): cumulative spend never exceeds the cap, and requests that
 * would exceed it are refused. Runs against the local runtime's D1, with
 * reservations sent in concurrent waves so they race for the last of the
 * budget, then settled with actual costs at or under their estimates (or
 * unknown, which keeps the reservation).
 */
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LocalStudio } from '../scripts/local-runtime.ts';
import { type Limits, reserve, settle } from '../src/budget/ledger.ts';
import { start } from './client.ts';

let studio: LocalStudio;
beforeAll(async () => {
  studio = await start();
});
afterAll(() => studio.dispose());

const RUNS = 200;
const seed = Number(process.env.P10_SEED ?? Date.now() % 2 ** 31);

type Totals = { studio: number; users: Map<string, number>; sessions: Map<string, number> };

async function totals(): Promise<Totals> {
  const db = studio.db;
  const all = await db.prepare('SELECT user_id, session_id, charge_micros FROM budget_ledger').all<{
    user_id: string;
    session_id: string | null;
    charge_micros: number;
  }>();
  const t: Totals = { studio: 0, users: new Map(), sessions: new Map() };
  for (const row of all.results) {
    t.studio += row.charge_micros;
    t.users.set(row.user_id, (t.users.get(row.user_id) ?? 0) + row.charge_micros);
    if (row.session_id !== null)
      t.sessions.set(row.session_id, (t.sessions.get(row.session_id) ?? 0) + row.charge_micros);
  }
  return t;
}

function withinCaps(t: Totals, limits: Limits): boolean {
  if (t.studio > limits.capMicros) return false;
  for (const v of t.users.values()) if (v > limits.userCapMicros) return false;
  for (const v of t.sessions.values()) if (v > limits.sessionCapMicros) return false;
  return true;
}

/** Would `micros` for (user, session) cross a cap at these totals? */
function crosses(t: Totals, limits: Limits, user: string, session: string | null, micros: number): boolean {
  return (
    t.studio + micros > limits.capMicros ||
    (t.users.get(user) ?? 0) + micros > limits.userCapMicros ||
    (session !== null && (t.sessions.get(session) ?? 0) + micros > limits.sessionCapMicros)
  );
}

const op = fc.record({
  user: fc.integer({ min: 0, max: 2 }),
  session: fc.option(fc.integer({ min: 0, max: 1 }), { nil: null }),
  micros: fc.integer({ min: 0, max: 700 }),
  // How the call settles: a fraction of its estimate, or null for an unknown cost.
  settleAt: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: null }),
});

const scenario = fc.record({
  limits: fc.record({
    capMicros: fc.integer({ min: 1, max: 2000 }),
    userCapMicros: fc.integer({ min: 1, max: 1500 }),
    sessionCapMicros: fc.integer({ min: 1, max: 1000 }),
  }),
  waves: fc.array(fc.array(op, { minLength: 1, maxLength: 6 }), { minLength: 1, maxLength: 4 }),
});

describe('P10: the spend cap holds', () => {
  it(`never commits past any cap and refuses exactly the calls that would cross one (${RUNS} runs, concurrent waves)`, async () => {
    console.info(`P10 seed ${seed}`);
    let id = 0;
    let accepted = 0;
    let refused = 0;
    await fc.assert(
      fc.asyncProperty(scenario, async ({ limits, waves }) => {
        await studio.db.prepare('DELETE FROM budget_ledger').run();
        for (const wave of waves) {
          const before = await totals();
          const calls = wave.map((o) => ({
            ...o,
            id: `p${++id}`,
            userId: `u${o.user}`,
            sessionId: o.session === null ? null : `u${o.user}s${o.session}`,
          }));
          const results = await Promise.all(
            calls.map((c) =>
              reserve(
                studio.db,
                limits,
                { id: c.id, userId: c.userId, sessionId: c.sessionId, kind: 'model', detail: 'p10', micros: c.micros },
                0,
              ),
            ),
          );
          const after = await totals();
          for (const result of results) {
            if (result.ok) accepted++;
            else refused++;
          }
          if (!withinCaps(after, limits)) return false;
          for (const [i, result] of results.entries()) {
            const c = calls[i] as (typeof calls)[number];
            // Within a wave totals only grow, so a refusal must still be justified at the end of it.
            if (!result.ok && !crosses(after, limits, c.userId, c.sessionId, c.micros)) return false;
            // A lone call is decided exactly as the caps say.
            if (calls.length === 1 && result.ok === crosses(before, limits, c.userId, c.sessionId, c.micros))
              return false;
          }
          await Promise.all(
            calls.map((c, i) =>
              results[i]?.ok === true
                ? settle(studio.db, c.id, c.settleAt === null ? null : Math.floor(c.micros * c.settleAt), 1)
                : Promise.resolve(),
            ),
          );
          const settled = await totals();
          if (!withinCaps(settled, limits) || settled.studio > after.studio) return false;
        }
        return true;
      }),
      { numRuns: RUNS, seed },
    );
    // The scenarios exercise both outcomes.
    expect(accepted).toBeGreaterThan(100);
    expect(refused).toBeGreaterThan(100);
  });

  it(`gives the last of the budget to exactly as many racing calls as fit (${RUNS} runs)`, async () => {
    let id = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 1000 }),
        fc.integer({ min: 1, max: 300 }),
        fc.integer({ min: 2, max: 12 }),
        fc.integer({ min: 0, max: 999 }),
        async (cap, micros, racers, already) => {
          await studio.db.prepare('DELETE FROM budget_ledger').run();
          const limits: Limits = { capMicros: cap, userCapMicros: cap, sessionCapMicros: cap };
          const spent = Math.min(already, cap);
          if (spent > 0)
            await reserve(
              studio.db,
              limits,
              { id: `pre${++id}`, userId: 'other', sessionId: null, kind: 'model', detail: 'p10', micros: spent },
              0,
            );
          const results = await Promise.all(
            Array.from({ length: racers }, (_, i) =>
              reserve(
                studio.db,
                limits,
                { id: `race${++id}`, userId: `racer${i}`, sessionId: null, kind: 'model', detail: 'p10', micros },
                0,
              ),
            ),
          );
          const won = results.filter((r) => r.ok).length;
          const t = await totals();
          return won === Math.min(racers, Math.floor((cap - spent) / micros)) && t.studio <= cap;
        },
      ),
      { numRuns: RUNS, seed: seed + 1 },
    );
  });
});
