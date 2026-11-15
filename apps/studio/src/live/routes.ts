/** /api/live/sessions: create a live lesson, read its state, and open its WebSocket. */
import { authed, publicUser } from '../auth/routes.ts';
import { checkOrigin, requireSession, studioOrigin } from '../auth/session.ts';
import { liveSessionOf } from '../budget/for-request.ts';
import { randomId } from '../db.ts';
import { studioError } from '../errors.ts';
import { json, readJson } from '../http.ts';
import type { Context } from '../router.ts';

const stub = (ctx: Context, id: string) => ctx.env.LIVE.get(ctx.env.LIVE.idFromName(id));

export async function createLive(ctx: Context): Promise<Response> {
  const session = await authed(ctx);
  const body: Record<string, unknown> = /^application\/json\b/i.test(ctx.request.headers.get('content-type') ?? '')
    ? await readJson(ctx.request, 4096)
    : {};
  const title = typeof body.title === 'string' ? body.title.slice(0, 200) : '';
  const id = randomId();
  const { now, config } = ctx;
  const expiresAt = now + config.liveMs;
  await ctx.env.DB.prepare(
    'INSERT INTO live_sessions (id, user_id, title, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)',
  )
    .bind(id, session.user.id, title, now, expiresAt)
    .run();
  await stub(ctx, id).init({
    id,
    userId: session.user.id,
    createdAt: now,
    expiresAt,
    capMicros: config.sessionCapMicros,
  });
  return json(
    {
      id,
      title,
      user: publicUser(session),
      websocket: `/api/live/sessions/${id}/ws`,
      header: 'x-omni-live-session',
      createdAt: now,
      expiresAt,
      budget: { spentUsd: 0, capUsd: config.sessionCapMicros / 1_000_000 },
    },
    201,
  );
}

export async function readLive(ctx: Context): Promise<Response> {
  const session = await authed(ctx);
  const row = await liveSessionOf(ctx, session.user.id, ctx.params.id ?? '');
  const info = await stub(ctx, row.id).info();
  return json({
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    seq: info.seq,
    budget: info.budget,
    sockets: info.sockets,
  });
}

/**
 * The page's WebSocket. Browsers do not apply CORS to WebSockets, so the
 * Origin header must be present and be the studio's (cross-site WebSocket
 * hijacking), on top of the session cookie and ownership.
 */
export async function liveSocket(ctx: Context): Promise<Response> {
  const { request } = ctx;
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    throw studioError('OMNI_STUDIO_BAD_REQUEST', 'Open this path as a WebSocket.', {
      details: { issues: ['no Upgrade: websocket'] },
    });
  }
  checkOrigin(request, studioOrigin(request, ctx.config.origin), true);
  const session = await requireSession(ctx.env.DB, request, ctx.now);
  const row = await liveSessionOf(ctx, session.user.id, ctx.params.id ?? '');
  const after = ctx.url.searchParams.get('after');
  const target = new URL('https://live/ws');
  if (after !== null) target.searchParams.set('after', after);
  return stub(ctx, row.id).fetch(new Request(target, { headers: request.headers }));
}
