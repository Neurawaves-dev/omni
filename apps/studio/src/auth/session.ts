/**
 * Login sessions (design 21): a random token in an HttpOnly, Secure,
 * SameSite=Lax cookie with the `__Host-` prefix (no Domain, Path=/), stored
 * only as its SHA-256. Each session has a CSRF token that state-changing
 * requests must echo in `x-csrf-token`, and they must come from the studio's
 * own origin when the browser says where they came from.
 */
import type { Db } from '../db.ts';
import { studioError } from '../errors.ts';
import { equalBytes, randomToken, sha256Hex } from './password.ts';

export const SESSION_COOKIE = '__Host-omni_session';
export const CSRF_HEADER = 'x-csrf-token';

export type User = { id: string; username: string; role: 'judge' | 'owner'; capMicros: number | null };
export type Session = { user: User; csrf: string; expiresAt: number; tokenHash: string };

export function sessionCookie(token: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`;
}

export const clearedCookie = (): string => `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get('cookie');
  if (header === null) return undefined;
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

/** Start a session for a user: the cookie value, the CSRF token and the expiry. */
export async function createSession(db: Db, userId: string, now: number, ttlMs: number) {
  const token = randomToken();
  const csrf = randomToken();
  const expiresAt = now + ttlMs;
  await db
    .prepare('INSERT INTO sessions (token_hash, user_id, csrf, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(await sha256Hex(token), userId, csrf, now, expiresAt)
    .run();
  return { token, csrf, expiresAt };
}

type Row = {
  token_hash: string;
  csrf: string;
  expires_at: number;
  id: string;
  username: string;
  role: 'judge' | 'owner';
  cap_micros: number | null;
  disabled: number;
};

/** The session of a request, or null. An expired session is deleted. */
export async function readSession(db: Db, request: Request, now: number): Promise<Session | null> {
  const token = readCookie(request, SESSION_COOKIE);
  if (token === undefined || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const tokenHash = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT s.token_hash, s.csrf, s.expires_at, u.id, u.username, u.role, u.cap_micros, u.disabled
         FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?1`,
    )
    .bind(tokenHash)
    .first<Row>();
  if (row === null) return null;
  if (row.expires_at <= now || row.disabled !== 0) {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(tokenHash).run();
    return null;
  }
  return {
    user: { id: row.id, username: row.username, role: row.role, capMicros: row.cap_micros },
    csrf: row.csrf,
    expiresAt: row.expires_at,
    tokenHash,
  };
}

export async function deleteSession(db: Db, tokenHash: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(tokenHash).run();
}

/** The session of a request, or OMNI_STUDIO_UNAUTHENTICATED. */
export async function requireSession(db: Db, request: Request, now: number): Promise<Session> {
  const session = await readSession(db, request, now);
  if (session === null) throw studioError('OMNI_STUDIO_UNAUTHENTICATED', 'Sign in first: no valid session.');
  return session;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The origin pages are served from: the configured one, else the request's own. */
export function studioOrigin(request: Request, configured: string | undefined): string {
  return configured ?? new URL(request.url).origin;
}

/**
 * Refuse a request the browser marks as coming from another site: an Origin
 * header that is not the studio's, or Sec-Fetch-Site other than same-origin
 * (or none, for a typed URL). Clients that send neither (servers, curl) pass
 * this check and still need the CSRF token.
 */
export function checkOrigin(request: Request, origin: string, requireHeader = false): void {
  const sent = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if (sent !== null && sent !== origin) {
    throw studioError('OMNI_STUDIO_CSRF', `Requests from ${sent} are not allowed.`, { details: { origin: sent } });
  }
  if (site !== null && site !== 'same-origin' && site !== 'none') {
    throw studioError('OMNI_STUDIO_CSRF', 'Cross-site requests are not allowed.', { details: { secFetchSite: site } });
  }
  if (requireHeader && sent === null) {
    throw studioError('OMNI_STUDIO_CSRF', 'This request must carry an Origin header.', { details: { origin: null } });
  }
}

/** For a state-changing method: the same-origin check, then the session's CSRF token. */
export function checkCsrf(request: Request, session: Session, origin: string): void {
  if (SAFE_METHODS.has(request.method)) return;
  checkOrigin(request, origin);
  const sent = request.headers.get(CSRF_HEADER) ?? '';
  const encoder = new TextEncoder();
  if (sent === '' || !equalBytes(encoder.encode(sent), encoder.encode(session.csrf))) {
    throw studioError('OMNI_STUDIO_CSRF', `Missing or wrong ${CSRF_HEADER} header.`, {
      details: { header: CSRF_HEADER },
    });
  }
}
