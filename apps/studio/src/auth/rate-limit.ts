/**
 * Rate limits in D1. Each check is one conditional INSERT, so parallel
 * requests cannot slip past a limit between a count and a write.
 */
import type { Db } from '../db.ts';
import { studioError } from '../errors.ts';

/** Allow one more hit in `bucket`, or throw OMNI_STUDIO_RATE_LIMITED with the seconds to wait. */
export async function hit(db: Db, bucket: string, limit: number, windowMs: number, now: number): Promise<void> {
  const since = now - windowMs;
  const [, inserted] = (await db.batch([
    db.prepare('DELETE FROM rate_hits WHERE bucket = ?1 AND at <= ?2').bind(bucket, since),
    db
      .prepare(
        'INSERT INTO rate_hits (bucket, at) SELECT ?1, ?2 WHERE (SELECT COUNT(*) FROM rate_hits WHERE bucket = ?1 AND at > ?3) < ?4',
      )
      .bind(bucket, now, since, limit),
  ])) as [unknown, { meta: { changes: number } }];
  if (inserted.meta.changes === 1) return;
  const oldest = await db
    .prepare('SELECT MIN(at) AS at FROM rate_hits WHERE bucket = ?1 AND at > ?2')
    .bind(bucket, since)
    .first<{ at: number | null }>();
  const retryAfterSeconds = Math.max(1, Math.ceil(((oldest?.at ?? now) + windowMs - now) / 1000));
  throw studioError('OMNI_STUDIO_RATE_LIMITED', `Too many requests; try again in ${retryAfterSeconds} s.`, {
    details: { retryAfterSeconds, limit, windowSeconds: windowMs / 1000 },
  });
}

export type LoginLimits = { maxFailures: number; maxFailuresPerIp: number; windowMs: number };

/**
 * Record a login attempt as a failure before the password is checked, unless
 * the username or the address already has too many failures in the window
 * (for the username, only failures after its last success count). Returns the
 * attempt id, which `loginSucceeded` flips to a success.
 */
export async function beginLogin(
  db: Db,
  username: string,
  ip: string,
  limits: LoginLimits,
  now: number,
): Promise<number> {
  const since = now - limits.windowMs;
  const userFailures = `(SELECT COUNT(*) FROM login_attempts WHERE username = ?1 AND ok = 0 AND at > MAX(?3,
      COALESCE((SELECT MAX(at) FROM login_attempts WHERE username = ?1 AND ok = 1), 0)))`;
  const ipFailures = '(SELECT COUNT(*) FROM login_attempts WHERE ip = ?2 AND ok = 0 AND at > ?3)';
  const row = await db
    .prepare(
      `INSERT INTO login_attempts (username, ip, ok, at) SELECT ?1, ?2, 0, ?4
        WHERE ${userFailures} < ?5 AND ${ipFailures} < ?6 RETURNING id`,
    )
    .bind(username, ip, since, now, limits.maxFailures, limits.maxFailuresPerIp)
    .first<{ id: number }>();
  if (row !== null) return Number(row.id);
  const oldest = await db
    .prepare(`SELECT MIN(at) AS at FROM login_attempts WHERE ok = 0 AND at > ?3 AND (username = ?1 OR ip = ?2)`)
    .bind(username, ip, since)
    .first<{ at: number | null }>();
  const retryAfterSeconds = Math.max(1, Math.ceil(((oldest?.at ?? now) + limits.windowMs - now) / 1000));
  throw studioError('OMNI_STUDIO_RATE_LIMITED', `Too many failed logins; try again in ${retryAfterSeconds} s.`, {
    details: { retryAfterSeconds },
  });
}

export async function loginSucceeded(db: Db, attemptId: number): Promise<void> {
  await db.prepare('UPDATE login_attempts SET ok = 1 WHERE id = ?1').bind(attemptId).run();
}
