/** /api/live/sessions: create a live lesson (Omni's engine or the hosted one), read its state, and open its WebSocket. */
import { HOSTED_TOOLS, toolDefinitions } from '@omni/live/hosted';
import { randomToken, sha256Hex } from '../auth/password.ts';
import { authed, publicUser } from '../auth/routes.ts';
import { checkOrigin, requireSession, studioOrigin } from '../auth/session.ts';
import { liveSessionOf, meterForSession } from '../budget/for-request.ts';
import { settle, spend } from '../budget/ledger.ts';
import { randomId } from '../db.ts';
import { type CallTerms, callCost, callTerms } from '../engine/agent-meter.ts';
import { type MintedSession, mintSession } from '../engine/mint.ts';
import { studioError } from '../errors.ts';
import { json, readJson } from '../http.ts';
import type { Context } from '../router.ts';

const stub = (ctx: Context, id: string) => ctx.env.LIVE.get(ctx.env.LIVE.idFromName(id));

/** Platform mode: the model that answers is the platform's, so only the tools that act on the page alone are offered. */
const PLATFORM_TOOLS: readonly string[] = ['goto_step'];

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
  let terms: CallTerms | null = null;
  if (engine === 'hosted') {
    const options = hostedOptions(body);
    if (config.hostedModel === 'custom') {
      if (config.models.length === 0) {
        throw studioError('OMNI_STUDIO_NOT_CONFIGURED', "No model is configured for the hosted engine's chat route.", {
          details: { missing: 'STUDIO_MODELS' },
          hint: "Set `STUDIO_MODELS` to a model with a price row, or leave `STUDIO_HOSTED_MODEL` at `platform` so the platform's own model answers.",
        });
      }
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
      // Metered by time: hold the call's longest duration at the per-minute price before anything is created. The
      // ledger refuses (402) if it would cross a cap, and the hold is released if the platform refuses the call.
      terms = callTerms(config);
      const ticket = await meterForSession(ctx, session, id, false).reserve(
        'agent',
        `hosted call, up to ${terms.seconds} s`,
        terms.reserveMicros,
      );
      try {
        minted = await mintSession(ctx.env, {
          tools: toolDefinitions(HOSTED_TOOLS.filter((t) => PLATFORM_TOOLS.includes(t.name))),
          maxDurationSeconds: terms.seconds,
          ...options,
        });
      } catch (error) {
        await ticket.settle(0);
        throw error;
      }
    }
  }
  await ctx.env.DB.prepare(
    'INSERT INTO live_sessions (id, user_id, title, created_at, expires_at, engine, engine_key_hash, engine_session, engine_max_seconds, engine_rate_micros) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)',
  )
    .bind(
      id,
      session.user.id,
      title,
      now,
      expiresAt,
      engine,
      keyHash,
      minted?.id ?? null,
      terms?.seconds ?? null,
      terms?.rateMicros ?? null,
    )
    .run();
  await stub(ctx, id).init({
    id,
    userId: session.user.id,
    createdAt: now,
    expiresAt,
    capMicros: config.sessionCapMicros,
  });
  const held = terms?.reserveMicros ?? 0;
  if (held > 0) await stub(ctx, id).meter({ spentMicros: held, capMicros: config.sessionCapMicros });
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
      budget: { spentUsd: held / 1_000_000, capUsd: config.sessionCapMicros / 1_000_000 },
      // A call metered by time: its limit in seconds and the per-minute price in micro-dollars it was held at.
      ...(terms === null ? {} : { call: { seconds: terms.seconds, microsPerMinute: terms.rateMicros } }),
      // What the page needs to join the call; the engine's key and the chat route's key stay on the server.
      ...(minted === null
        ? {}
        : { connection: { url: minted.url, token: minted.token, expiresAt: Math.min(minted.expiresAt, expiresAt) } }),
    },
    201,
  );
}

/**
 * POST /api/live/sessions/:id/end: the page says the call is over. A hosted call metered by time is settled by its
 * real duration (from the session's creation to now, whole seconds, at most its limit) in place of the reservation
 * made when it started. Ending twice settles once; a session that is not metered by time has nothing to settle.
 */
export async function endLive(ctx: Context): Promise<Response> {
  const session = await authed(ctx);
  const id = ctx.params.id ?? '';
  if (!/^[0-9a-f]{32}$/.test(id)) throw studioError('OMNI_STUDIO_NOT_FOUND', 'No such live session.');
  const { env, config, now } = ctx;
  type Row = { created_at: number; engine_max_seconds: number | null; engine_rate_micros: number | null };
  const claimed = await env.DB.prepare(
    'UPDATE live_sessions SET ended_at = ?2 WHERE id = ?1 AND user_id = ?3 AND ended_at IS NULL RETURNING created_at, engine_max_seconds, engine_rate_micros',
  )
    .bind(id, now, session.user.id)
    .first<Row>();
  if (claimed === null) {
    const row = await env.DB.prepare('SELECT user_id FROM live_sessions WHERE id = ?1')
      .bind(id)
      .first<{ user_id: string }>();
    if (row === null || row.user_id !== session.user.id)
      throw studioError('OMNI_STUDIO_NOT_FOUND', 'No such live session.');
    const total = await env.DB.prepare(
      "SELECT COALESCE(SUM(charge_micros), 0) AS micros FROM budget_ledger WHERE session_id = ?1 AND kind = 'agent'",
    )
      .bind(id)
      .first<{ micros: number }>();
    return json({ id, ended: true, chargedUsd: Number(total?.micros ?? 0) / 1_000_000 });
  }
  if (claimed.engine_max_seconds === null || claimed.engine_rate_micros === null) return json({ id, ended: true });
  const cost = callCost(
    { seconds: claimed.engine_max_seconds, rateMicros: claimed.engine_rate_micros },
    claimed.created_at,
    now,
  );
  const held = await env.DB.prepare(
    "SELECT id FROM budget_ledger WHERE session_id = ?1 AND kind = 'agent' AND status = 'reserved'",
  )
    .bind(id)
    .first<{ id: string }>();
  if (held !== null) await settle(env.DB, held.id, cost.micros, now);
  const spent = await spend(env.DB, session.user.id, id);
  await stub(ctx, id)
    .meter({ spentMicros: spent.session ?? 0, capMicros: config.sessionCapMicros })
    .catch(() => undefined);
  return json({ id, ended: true, seconds: cost.seconds, chargedUsd: cost.micros / 1_000_000 });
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
