/** /api/auth/*: login, logout and the current user. */
import { microsToUsd } from '../config.ts';
import { studioError } from '../errors.ts';
import { clientIp, json, readJson } from '../http.ts';
import type { Context } from '../router.ts';
import { DUMMY_HASH, verifyPassword } from './password.ts';
import { beginLogin, loginSucceeded } from './rate-limit.ts';
import {
  checkCsrf,
  checkOrigin,
  clearedCookie,
  createSession,
  deleteSession,
  readSession,
  requireSession,
  type Session,
  sessionCookie,
  studioOrigin,
} from './session.ts';

const USERNAME = /^[a-z0-9][a-z0-9._-]{1,31}$/;

type UserRow = { id: string; username: string; password_hash: string; role: 'judge' | 'owner'; disabled: number };

export async function login(ctx: Context): Promise<Response> {
  const { request, env, config, now } = ctx;
  // No session yet, so no CSRF token: refuse other origins and require JSON (a cross-site form cannot send it).
  checkOrigin(request, studioOrigin(request, config.origin));
  const body = await readJson(request, 4096);
  const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (username === '' || username.length > 64 || password === '' || password.length > 1024) {
    throw studioError('OMNI_STUDIO_BAD_REQUEST', 'Send { "username", "password" }.', {
      details: { issues: ['username and password are required strings'] },
    });
  }
  const attempt = await beginLogin(
    env.DB,
    username,
    clientIp(request),
    {
      maxFailures: config.loginMaxFailures,
      maxFailuresPerIp: config.loginMaxFailuresPerIp,
      windowMs: config.loginWindowMs,
    },
    now,
  );
  const user = USERNAME.test(username)
    ? await env.DB.prepare('SELECT id, username, password_hash, role, disabled FROM users WHERE username = ?1')
        .bind(username)
        .first<UserRow>()
    : null;
  // Always run PBKDF2, so the time taken does not tell whether the username exists.
  const ok = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
  if (user === null || !ok || user.disabled !== 0) {
    throw studioError('OMNI_STUDIO_BAD_LOGIN', 'Wrong username or password.');
  }
  await loginSucceeded(env.DB, attempt);
  const { token, csrf, expiresAt } = await createSession(env.DB, user.id, now, config.sessionMs);
  return json({ user: { id: user.id, username: user.username, role: user.role }, csrf, expiresAt }, 200, {
    'set-cookie': sessionCookie(token, (expiresAt - now) / 1000),
  });
}

export async function logout(ctx: Context): Promise<Response> {
  const { request, env, config, now } = ctx;
  const session = await readSession(env.DB, request, now);
  if (session !== null) {
    checkCsrf(request, session, studioOrigin(request, config.origin));
    await deleteSession(env.DB, session.tokenHash);
  }
  return json({ ok: true }, 200, { 'set-cookie': clearedCookie() });
}

export async function me(ctx: Context): Promise<Response> {
  const session = await requireSession(ctx.env.DB, ctx.request, ctx.now);
  return json({ user: publicUser(session), csrf: session.csrf, expiresAt: session.expiresAt });
}

export const publicUser = (s: Session) => ({ id: s.user.id, username: s.user.username, role: s.user.role });

/** The session of a request, with the CSRF check for state-changing methods. */
export async function authed(ctx: Context): Promise<Session> {
  const session = await requireSession(ctx.env.DB, ctx.request, ctx.now);
  checkCsrf(ctx.request, session, studioOrigin(ctx.request, ctx.config.origin));
  return session;
}

/** The user's cap: their own override, else the configured per-user cap. */
export const userCap = (s: Session, fallback: number): number => s.user.capMicros ?? fallback;

export const usd = (micros: number) => Math.round(microsToUsd(micros) * 1e6) / 1e6;
