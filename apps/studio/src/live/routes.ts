/** /api/live/sessions: create a live lesson (Omni's engine or the hosted one), read its state, and open its WebSocket. */
import { HOSTED_TOOLS, toolDefinitions } from '@omni/live/hosted';
import { randomToken, sha256Hex } from '../auth/password.ts';
import { authed, publicUser } from '../auth/routes.ts';
import { checkOrigin, requireSession, studioOrigin } from '../auth/session.ts';
import { liveSessionOf } from '../budget/for-request.ts';
import { randomId } from '../db.ts';
import { type MintedSession, mintSession } from '../engine/mint.ts';
import { studioError } from '../errors.ts';
import { json, readJson } from '../http.ts';
import type { Context } from '../router.ts';

const stub = (ctx: Context, id: string) => ctx.env.LIVE.get(ctx.env.LIVE.idFromName(id));

/** Platform mode: the model that answers is the platform's, so only the tools that act on the page alone are offered. */
const PLATFORM_TOOLS: readonly string[] = ['goto_step'];

/** The platform's call limit for a live session: whole minutes, from 1 to 60. */
export const callSeconds = (liveMs: number): number => Math.min(3600, Math.max(60, Math.floor(liveMs / 60_000) * 60));

/** The hosted session's options from the page: language, voice and the lesson's instructions. */
function hostedOptions(body: Record<string, unknown>): { language: string; voice?: string; instructions: string } {
  const issues: string[] = [];
  const language = body.language ?? 'en';
  if (typeof language !== 'string' || !/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language))
    issues.push('language must be a BCP-47 tag such as "en" or "ar"');
  const voice = body.voice;
  if (voice !== undefined && (typeof voice !== 'string' || !/^[\w.:-]{1,128}$/.test(voice)))
    issues.push('voice must be an id of letters, digits, "_", "-", "." or ":"');
  const instructions = body.instructions ?? '';
  if (typeof instructions !== 'string' || instructions.length > 4000)
    issues.push('instructions must be text of at most 4,000 characters');
  if (issues.length > 0) {
    throw studioError('OMNI_STUDIO_BAD_REQUEST', `The hosted session options are invalid: ${issues[0]}.`, {
      details: { issues },
    });
  }
  return {
    language: language as string,
    ...(voice === undefined ? {} : { voice: voice as string }),
    instructions: instructions as string,
  };
}

export async function createLive(ctx: Context): Promise<Response> {
  const session = await authed(ctx);
  const body: Record<string, unknown> = /^application\/json\b/i.test(ctx.request.headers.get('content-type') ?? '')
    ? await readJson(ctx.request, 8192)
    : {};
  const title = typeof body.title === 'string' ? body.title.slice(0, 200) : '';
  const engine = body.engine ?? 'omni';
  if (engine !== 'omni' && engine !== 'hosted') {
    throw studioError('OMNI_STUDIO_BAD_REQUEST', 'engine must be "omni" or "hosted".', {
      details: { issues: ['engine must be "omni" or "hosted"'] },
    });
  }
  const id = randomId();
  const { now, config } = ctx;
  const expiresAt = now + config.liveMs;
  // The hosted engine: mint the platform's session first. In custom mode the platform calls the studio's chat route
  // with a random key; only the key's hash is kept. In platform mode the platform's own model answers: no key, no
  // route. Nothing is stored if minting fails.
  let minted: MintedSession | null = null;
  let keyHash: string | null = null;
  if (engine === 'hosted') {
    const options = hostedOptions(body);
    if (config.hostedModel === 'custom') {
      const key = randomToken(32);
      keyHash = await sha256Hex(key);
      const origin = studioOrigin(ctx.request, config.origin);
      minted = await mintSession(ctx.env, {
        llm: {
          baseUrl: `${origin}/api/engine/${id}`,
          apiKey: key,
          extraBody: { omni_session: id, omni_effort: config.engineEffort, omni_lang: options.language },
        },
        tools: toolDefinitions(),
        ...options,
      });
    } else {
      minted = await mintSession(ctx.env, {
        tools: toolDefinitions(HOSTED_TOOLS.filter((t) => PLATFORM_TOOLS.includes(t.name))),
        maxDurationSeconds: callSeconds(config.liveMs),
        ...options,
      });
    }
  }
  await ctx.env.DB.prepare(
    'INSERT INTO live_sessions (id, user_id, title, created_at, expires_at, engine, engine_key_hash, engine_session) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)',
  )
    .bind(id, session.user.id, title, now, expiresAt, engine, keyHash, minted?.id ?? null)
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
      engine,
      user: publicUser(session),
      websocket: `/api/live/sessions/${id}/ws`,
      header: 'x-omni-live-session',
      createdAt: now,
      expiresAt,
      budget: { spentUsd: 0, capUsd: config.sessionCapMicros / 1_000_000 },
      // What the page needs to join the call; the engine's key and the chat route's key stay on the server.
      ...(minted === null
        ? {}
        : { connection: { url: minted.url, token: minted.token, expiresAt: Math.min(minted.expiresAt, expiresAt) } }),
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
