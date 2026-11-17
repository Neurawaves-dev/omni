/**
 * The budget ledger (R22.2, P10). Every paid call is priced before it runs,
 * reserved, then settled with what it actually cost:
 *
 * 1. `reserve` inserts a `reserved` row whose charge is the estimate, in ONE
 *    `INSERT ... SELECT ... WHERE` statement that also checks the studio
 *    total, the user's total and the live session's total against their caps.
 *    SQLite runs a statement atomically and D1 runs one statement at a time,
 *    so two calls racing for the last of the budget cannot both get in.
 * 2. `settle` replaces the charge with the actual cost (or keeps the
 *    reservation when the cost is unknown, which never under-counts).
 *
 * Spend can only cross a cap if a provider bills more than the estimate. The
 * proxies make estimates upper bounds (output tokens are clamped to what was
 * reserved, input is priced per byte), and an overrun is recorded with
 * `overrun = 1` and counted at once, so the next call is refused.
 */
import type { Db } from '../db.ts';

export type Limits = {
  capMicros: number;
  userCapMicros: number;
  sessionCapMicros: number;
};

export type Reservation = {
  id: string;
  userId: string;
  sessionId: string | null;
  kind: 'model' | 'speech' | 'transcribe' | 'agent';
  /** The model id or voice model, for the owner's reports. */
  detail: string;
  micros: number;
};

export type Scope = 'studio' | 'user' | 'session';

export type Refusal = {
  ok: false;
  scope: Scope;
  /** What the refusing scope has committed, its cap and what this call needed, in micro-dollars. */
  spentMicros: number;
  capMicros: number;
  neededMicros: number;
};

export type ReserveResult = { ok: true; id: string } | Refusal;

export type Spend = { studio: number; user: number; session: number | null };

const RESERVE = `INSERT INTO budget_ledger
  (id, user_id, session_id, kind, detail, status, reserved_micros, charge_micros, created_at)
SELECT ?1, ?2, ?3, ?4, ?5, 'reserved', ?6, ?6, ?7
WHERE (SELECT COALESCE(SUM(charge_micros), 0) FROM budget_ledger) + ?6 <= ?8
  AND (SELECT COALESCE(SUM(charge_micros), 0) FROM budget_ledger WHERE user_id = ?2) + ?6 <= ?9
  AND (?3 IS NULL OR (SELECT COALESCE(SUM(charge_micros), 0) FROM budget_ledger WHERE session_id = ?3) + ?6 <= ?10)`;

const SPEND = `SELECT
  (SELECT COALESCE(SUM(charge_micros), 0) FROM budget_ledger) AS studio,
  (SELECT COALESCE(SUM(charge_micros), 0) FROM budget_ledger WHERE user_id = ?1) AS user,
  (SELECT COALESCE(SUM(charge_micros), 0) FROM budget_ledger WHERE session_id = ?2) AS session`;

function checkMicros(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError(`${name} must be a whole number of micro-dollars >= 0`);
}

/** Committed spend (reservations plus settled costs) for the studio, a user and a session. */
export async function spend(db: Db, userId: string, sessionId: string | null): Promise<Spend> {
  const row = await db
    .prepare(SPEND)
    .bind(userId, sessionId)
    .first<{ studio: number; user: number; session: number }>();
  return {
    studio: Number(row?.studio ?? 0),
    user: Number(row?.user ?? 0),
    session: sessionId === null ? null : Number(row?.session ?? 0),
  };
}

/** Reserve `micros` for a call, or refuse it because a cap would be crossed. */
export async function reserve(db: Db, limits: Limits, r: Reservation, now: number): Promise<ReserveResult> {
  checkMicros('micros', r.micros);
  const result = await db
    .prepare(RESERVE)
    .bind(
      r.id,
      r.userId,
      r.sessionId,
      r.kind,
      r.detail,
      r.micros,
      now,
      limits.capMicros,
      limits.userCapMicros,
      limits.sessionCapMicros,
    )
    .run();
  if (result.meta.changes === 1) return { ok: true, id: r.id };
  // Refused. Read the totals to say which cap; they may have moved since, which only affects the message.
  const s = await spend(db, r.userId, r.sessionId);
  const scopes: [Scope, number, number][] = [
    ['studio', s.studio, limits.capMicros],
    ['user', s.user, limits.userCapMicros],
    ...(s.session === null ? [] : ([['session', s.session, limits.sessionCapMicros]] as [Scope, number, number][])),
  ];
  const [scope, spent, cap] = scopes.find(([, used, limit]) => used + r.micros > limit) ??
    scopes[0] ?? ['studio', 0, 0];
  return { ok: false, scope, spentMicros: spent, capMicros: cap, neededMicros: r.micros };
}

export type Settlement = { chargedMicros: number; overrun: boolean; settled: boolean };

/**
 * Settle a reservation with the actual cost, or `null` when it is unknown
 * (the reservation then stays as the charge). Settling twice changes nothing.
 */
export async function settle(db: Db, id: string, actualMicros: number | null, now: number): Promise<Settlement> {
  if (actualMicros !== null) checkMicros('actualMicros', actualMicros);
  const row = await db
    .prepare(
      `UPDATE budget_ledger
         SET status = 'settled',
             actual_micros = ?2,
             charge_micros = COALESCE(?2, reserved_micros),
             overrun = CASE WHEN ?2 IS NOT NULL AND ?2 > reserved_micros THEN 1 ELSE 0 END,
             settled_at = ?3
       WHERE id = ?1 AND status = 'reserved'
       RETURNING charge_micros, overrun`,
    )
    .bind(id, actualMicros, now)
    .first<{ charge_micros: number; overrun: number }>();
  if (row === null) {
    const current = await db
      .prepare('SELECT charge_micros, overrun FROM budget_ledger WHERE id = ?1')
      .bind(id)
      .first<{ charge_micros: number; overrun: number }>();
    return { chargedMicros: Number(current?.charge_micros ?? 0), overrun: current?.overrun === 1, settled: false };
  }
  return { chargedMicros: Number(row.charge_micros), overrun: Number(row.overrun) === 1, settled: true };
}
