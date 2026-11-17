/**
 * The meter for a signed-in request. A call made for a live lesson names its
 * session in the `x-omni-live-session` header: the session must be the user's
 * and still open, its spend counts against the per-session limit, and its
 * Durable Object gets the new total after each call.
 */
import type { Session } from '../auth/session.ts';
import { studioError } from '../errors.ts';
import type { Context } from '../router.ts';
import { Meter } from './meter.ts';

export const LIVE_SESSION_HEADER = 'x-omni-live-session';

export type LiveRow = { id: string; user_id: string; title: string; created_at: number; expires_at: number };

/** The user's live session, or OMNI_STUDIO_NOT_FOUND / OMNI_STUDIO_SESSION_ENDED. */
export async function liveSessionOf(ctx: Context, userId: string, id: string): Promise<LiveRow> {
  if (!/^[0-9a-f]{32}$/.test(id)) throw studioError('OMNI_STUDIO_NOT_FOUND', 'No such live session.');
  const row = await ctx.env.DB.prepare(
    'SELECT id, user_id, title, created_at, expires_at FROM live_sessions WHERE id = ?1',
  )
    .bind(id)
    .first<LiveRow>();
  if (row === null || row.user_id !== userId) throw studioError('OMNI_STUDIO_NOT_FOUND', 'No such live session.');
  if (row.expires_at <= ctx.now) throw studioError('OMNI_STUDIO_SESSION_ENDED', 'This live session has expired.');
  return row;
}

export async function meterFor(ctx: Context, session: Session): Promise<Meter> {
  const header = ctx.request.headers.get(LIVE_SESSION_HEADER);
  const live = header === null || header === '' ? null : await liveSessionOf(ctx, session.user.id, header);
  return meterForSession(ctx, session, live?.id ?? null);
}

/**
 * The meter for a user, and for a live session when `sessionId` names one (its Durable Object hears each settlement,
 * unless `notify` is false: a session being created has no Durable Object yet).
 */
export function meterForSession(ctx: Context, session: Session, sessionId: string | null, notify = true): Meter {
  const { config, env } = ctx;
  return new Meter({
    db: env.DB,
    limits: {
      capMicros: config.capMicros,
      userCapMicros: session.user.capMicros ?? config.userCapMicros,
      sessionCapMicros: config.sessionCapMicros,
    },
    userId: session.user.id,
    sessionId,
    now: () => Date.now(),
    waitUntil: (p) => ctx.exec.waitUntil(p),
    ...(sessionId === null || !notify
      ? {}
      : {
          onSessionSpend: async (spentMicros: number) => {
            const stub = env.LIVE.get(env.LIVE.idFromName(sessionId));
            await stub.meter({ spentMicros, capMicros: config.sessionCapMicros });
          },
        }),
  });
}
