/**
 * @omni/studio: the studio Worker (R22.2, R22.3, R26, design 21). Judges sign
 * in; every paid call (model or voice) goes through the budget ledger under a
 * hard cap; live lessons get a Durable Object with a WebSocket; renders live in
 * R2. The studio UI is static files built from browser/ (Preact), served from
 * dist/public through the `ASSETS` binding with the page's CSP.
 *
 * Routes (docs/agents/studio.md):
 *   GET  /, /live, /studio, /library, /themes   the app shell (index.html); any other path someone could type (/nope) gets
 *        the same shell with a 404 status, and a missing file or /api/* path gets a JSON 404
 *   GET  /assets/*, /fonts/*, /canvaskit/*, /scenes/*, /gallery/*, /ptt-tap.js, /favicon.svg   static files
 *   GET  /api/health
 *   POST /api/auth/login, POST /api/auth/logout, GET /api/auth/me
 *   GET  /api/budget[?session=<id>]
 *   GET  /api/config                       what the live page can offer (engines set up, model, limits)
 *   POST /api/llm/chat/completions         model proxy (OpenAI-compatible)
 *   POST /api/voice/speech, POST /api/voice/transcribe, GET /api/voice/voices
 *   POST /api/live/sessions, GET /api/live/sessions/:id, GET /api/live/sessions/:id/ws
 *   POST /api/live/sessions/:id/end       the page ends a call; a hosted call metered by time is settled by its real duration
 *   POST /api/engine/:id/chat/completions  the hosted engine's model endpoint (the platform calls it)
 *   POST /api/renders, GET /api/renders[?mine=1], GET /api/renders/:id,
 *   PUT  /api/renders/:id/content, GET /api/renders/:id/content[?download=1]
 *   DELETE /api/renders/:id                 (the user's own render only)
 */
import { login, logout, me } from './auth/routes.ts';
import { budget } from './budget/routes.ts';
import { readConfig } from './config.ts';
import { engineChat } from './engine/chat.ts';
import type { Env } from './env.ts';
import { errorResponse, studioError } from './errors.ts';
import { json, SECURITY_HEADERS, withHeaders } from './http.ts';
import { createLive, endLive, liveSocket, readLive } from './live/routes.ts';
import { modelProxy } from './proxy/model.ts';
import { voiceProxy } from './proxy/voice.ts';
import { createRender, deleteRender, downloadRender, listRenders, readRender, uploadRender } from './renders/routes.ts';
import { type Context, Router } from './router.ts';
import { uiConfig } from './ui/config.ts';
import { APP_ROUTES, cacheControl, isPagePath, pageCsp } from './ui/page.ts';

export { LiveSession } from './live/session.ts';

/**
 * A static file of the browser app. A page route of the single-page app (and the bare `/`) answers with index.html; a
 * path someone could type that is not a route (`/nope`) answers with the same shell and a 404 status, so the page
 * opens; any other path that is not a file is a JSON 404. Every answer carries the page's CSP.
 */
async function staticAsset(ctx: Context): Promise<Response> {
  const { request, env, url } = ctx;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    throw studioError('OMNI_STUDIO_METHOD', `${request.method} is not allowed here; use GET.`, {
      details: { allow: 'GET, HEAD' },
    });
  }
  const known = APP_ROUTES.includes(url.pathname);
  const page = known || isPagePath(url.pathname);
  // The assets service redirects /index.html and trailing slashes; the app shell is always asked for as "/".
  const response = await env.ASSETS.fetch(page ? new Request(new URL('/', url), request) : request);
  if (response.status === 404 || response.status === 307 || response.status === 308) {
    await response.body?.cancel().catch(() => undefined);
    throw studioError('OMNI_STUDIO_NOT_FOUND', `No route for ${url.pathname}.`);
  }
  const out = new Response(response.body, known || !page ? response : { status: 404, headers: response.headers });
  out.headers.set('content-security-policy', pageCsp(ctx.config.engineConnectSrc));
  out.headers.set('cache-control', page ? 'no-cache' : cacheControl(url.pathname));
  return out;
}

export const router = new Router()
  .on('GET', '/api/health', () => json({ ok: true }))
  .on('POST', '/api/auth/login', login)
  .on('POST', '/api/auth/logout', logout)
  .on('GET', '/api/auth/me', me)
  .on('GET', '/api/budget', budget)
  .on('GET', '/api/config', uiConfig)
  .on('POST', '/api/llm/chat/completions', modelProxy)
  .on('POST', '/api/voice/speech', voiceProxy)
  .on('POST', '/api/voice/transcribe', voiceProxy)
  .on('GET', '/api/voice/voices', voiceProxy)
  .on('POST', '/api/live/sessions', createLive)
  .on('GET', '/api/live/sessions/:id', readLive)
  .on('POST', '/api/live/sessions/:id/end', endLive)
  .on('GET', '/api/live/sessions/:id/ws', liveSocket)
  .on('POST', '/api/engine/:id/chat/completions', engineChat)
  .on('POST', '/api/renders', createRender)
  .on('GET', '/api/renders', listRenders)
  .on('GET', '/api/renders/:id', readRender)
  .on('PUT', '/api/renders/:id/content', uploadRender)
  .on('GET', '/api/renders/:id/content', downloadRender)
  .on('DELETE', '/api/renders/:id', deleteRender);

export default {
  async fetch(request: Request, env: Env, exec: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    let response: Response;
    try {
      const config = readConfig(env);
      // Everything outside /api is a file of the browser app.
      const api = url.pathname === '/api' || url.pathname.startsWith('/api/');
      const { handler, params } = api
        ? router.match(request.method, url.pathname)
        : { handler: staticAsset, params: {} };
      response = await handler({ request, env, exec, url, params, config, now: Date.now() });
    } catch (error) {
      response = errorResponse(error);
    }
    return withHeaders(response, SECURITY_HEADERS);
  },
} satisfies ExportedHandler<Env>;
