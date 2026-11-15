/**
 * @omni/studio: the studio Worker (R22.2, R22.3, R26, design 21). Judges sign
 * in; every paid call (model or voice) goes through the budget ledger under a
 * hard cap; live lessons get a Durable Object with a WebSocket; renders live in
 * R2. The page here is a minimal sign-in until the studio UI (T23).
 *
 * Routes (docs/agents/studio.md):
 *   GET  /                                 sign-in page (and /app.js, /app.css)
 *   GET  /api/health
 *   POST /api/auth/login, POST /api/auth/logout, GET /api/auth/me
 *   GET  /api/budget[?session=<id>]
 *   POST /api/llm/chat/completions         model proxy (OpenAI-compatible)
 *   POST /api/voice/speech, POST /api/voice/transcribe, GET /api/voice/voices
 *   POST /api/live/sessions, GET /api/live/sessions/:id, GET /api/live/sessions/:id/ws
 *   POST /api/engine/:id/chat/completions  the hosted engine's model endpoint (the platform calls it)
 *   POST /api/renders, GET /api/renders, GET /api/renders/:id,
 *   PUT  /api/renders/:id/content, GET /api/renders/:id/content
 */
import browserApp from 'virtual:browser-app';
import { login, logout, me } from './auth/routes.ts';
import { budget } from './budget/routes.ts';
import { readConfig } from './config.ts';
import { engineChat } from './engine/chat.ts';
import type { Env } from './env.ts';
import { errorResponse } from './errors.ts';
import { json, SECURITY_HEADERS, withHeaders } from './http.ts';
import { createLive, liveSocket, readLive } from './live/routes.ts';
import { modelProxy } from './proxy/model.ts';
import { voiceProxy } from './proxy/voice.ts';
import { createRender, downloadRender, listRenders, readRender, uploadRender } from './renders/routes.ts';
import { type Context, Router } from './router.ts';
import { PAGE_CSS, PAGE_HTML, pageCsp } from './ui/page.ts';

export { LiveSession } from './live/session.ts';

const asset = (body: string, type: string) => (ctx: Context) =>
  new Response(body, {
    headers: {
      'content-type': type,
      'cache-control': 'no-cache',
      'content-security-policy': pageCsp(ctx.config.engineConnectSrc),
    },
  });

export const router = new Router()
  .on('GET', '/', asset(PAGE_HTML, 'text/html; charset=utf-8'))
  .on('GET', '/app.js', asset(browserApp, 'text/javascript; charset=utf-8'))
  .on('GET', '/app.css', asset(PAGE_CSS, 'text/css; charset=utf-8'))
  .on('GET', '/api/health', () => json({ ok: true }))
  .on('POST', '/api/auth/login', login)
  .on('POST', '/api/auth/logout', logout)
  .on('GET', '/api/auth/me', me)
  .on('GET', '/api/budget', budget)
  .on('POST', '/api/llm/chat/completions', modelProxy)
  .on('POST', '/api/voice/speech', voiceProxy)
  .on('POST', '/api/voice/transcribe', voiceProxy)
  .on('GET', '/api/voice/voices', voiceProxy)
  .on('POST', '/api/live/sessions', createLive)
  .on('GET', '/api/live/sessions/:id', readLive)
  .on('GET', '/api/live/sessions/:id/ws', liveSocket)
  .on('POST', '/api/engine/:id/chat/completions', engineChat)
  .on('POST', '/api/renders', createRender)
  .on('GET', '/api/renders', listRenders)
  .on('GET', '/api/renders/:id', readRender)
  .on('PUT', '/api/renders/:id/content', uploadRender)
  .on('GET', '/api/renders/:id/content', downloadRender);

export default {
  async fetch(request: Request, env: Env, exec: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    let response: Response;
    try {
      const config = readConfig(env);
      const { handler, params } = router.match(request.method, url.pathname);
      response = await handler({ request, env, exec, url, params, config, now: Date.now() });
    } catch (error) {
      response = errorResponse(error);
    }
    return withHeaders(response, SECURITY_HEADERS);
  },
} satisfies ExportedHandler<Env>;
