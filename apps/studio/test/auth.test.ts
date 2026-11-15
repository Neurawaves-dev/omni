/** Auth on the local Workers runtime: PBKDF2 logins, cookies, expiry, logout, rate limits and CSRF. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type LocalStudio, ORIGIN } from '../scripts/local-runtime.ts';
import { hashPassword, PBKDF2_ITERATIONS, verifyPassword } from '../src/auth/password.ts';
import { Client, signedIn, start } from './client.ts';

let studio: LocalStudio;
beforeAll(async () => {
  studio = await start({ vars: { STUDIO_LOGIN_MAX_FAILURES_PER_IP: '8' } });
});
afterAll(() => studio.dispose());

const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;

describe('passwords', () => {
  it('hashes with PBKDF2-SHA-256 at 100,000 iterations and a random salt', async () => {
    const a = await hashPassword('secret one');
    const b = await hashPassword('secret one');
    expect(a).toMatch(new RegExp(`^pbkdf2-sha256\\$${PBKDF2_ITERATIONS}\\$[A-Za-z0-9_-]{22}\\$[A-Za-z0-9_-]{43}$`));
    expect(a).not.toBe(b);
    expect(await verifyPassword('secret one', a)).toBe(true);
    expect(await verifyPassword('secret two', a)).toBe(false);
    expect(await verifyPassword('secret one', 'pbkdf2-sha256$1$bad')).toBe(false);
    expect(await verifyPassword('x', `pbkdf2-sha256$${PBKDF2_ITERATIONS + 1}$AAAA$AAAA`)).toBe(false);
  });
});

describe('login and cookies', () => {
  it('sets an HttpOnly, Secure, SameSite=Lax __Host- cookie and stores only a hash of the token', async () => {
    await studio.addUser('ada', 'correct horse battery');
    const client = new Client(studio);
    const res = await client.login('ada', 'correct horse battery');
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/^__Host-omni_session=[A-Za-z0-9_-]{43}; /);
    for (const attr of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax', 'Max-Age=43200'])
      expect(cookie).toContain(attr);
    expect(cookie).not.toContain('Domain');
    const body = (await res.json()) as { user: { username: string; role: string }; csrf: string; expiresAt: number };
    expect(body.user).toMatchObject({ username: 'ada', role: 'judge' });
    expect(body.csrf).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const token = client.cookie.split('=')[1] as string;
    const rows = await studio.db.prepare('SELECT token_hash FROM sessions').all<{ token_hash: string }>();
    expect(rows.results.some((r) => r.token_hash.includes(token))).toBe(false);
    const me = await client.request('GET', '/api/auth/me');
    expect(me.status).toBe(200);
    expect(((await me.json()) as { csrf: string }).csrf).toBe(body.csrf);
  });

  it('gives one answer for a wrong password and an unknown user', async () => {
    await studio.addUser('bo', 'bo-real-password');
    const wrong = await new Client(studio).login('bo', 'nope');
    const unknown = await new Client(studio).login('nobody-here', 'nope');
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    const [a, b] = [
      (await wrong.json()) as { error: { message: string; code: string } },
      (await unknown.json()) as { error: { message: string } },
    ];
    expect(a.error.code).toBe('OMNI_STUDIO_BAD_LOGIN');
    expect(a.error.message).toBe(b.error.message);
    expect(wrong.headers.get('set-cookie')).toBeNull();
  });

  it('refuses requests without a session, with an unknown token, and from a disabled account', async () => {
    expect(await errorCode(await studio.fetch('/api/auth/me'))).toBe('OMNI_STUDIO_UNAUTHENTICATED');
    const forged = await studio.fetch('/api/auth/me', { headers: { cookie: `__Host-omni_session=${'A'.repeat(43)}` } });
    expect(forged.status).toBe(401);
    const { client, id } = await signedIn(studio, 'cy');
    await studio.db.prepare('UPDATE users SET disabled = 1 WHERE id = ?1').bind(id).run();
    expect((await client.request('GET', '/api/auth/me')).status).toBe(401);
  });

  it('expires sessions and deletes them', async () => {
    const { client, id } = await signedIn(studio, 'dee');
    await studio.db
      .prepare('UPDATE sessions SET expires_at = ?2 WHERE user_id = ?1')
      .bind(id, Date.now() - 1)
      .run();
    expect(await errorCode(await client.request('GET', '/api/auth/me'))).toBe('OMNI_STUDIO_UNAUTHENTICATED');
    const left = await studio.db
      .prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1')
      .bind(id)
      .first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  it('logs out: the cookie is cleared and the session is gone', async () => {
    const { client } = await signedIn(studio, 'eve');
    const res = await client.request('POST', '/api/auth/logout', {});
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await client.request('GET', '/api/auth/me')).status).toBe(401);
  });
});

describe('login rate limiting', () => {
  it('locks a username after 5 failures, even for the right password, and says when to retry', async () => {
    await studio.addUser('fay', 'fay-right-password');
    const headers = { 'cf-connecting-ip': '203.0.113.7' };
    for (let i = 0; i < 5; i++) {
      const res = await new Client(studio).request(
        'POST',
        '/api/auth/login',
        { username: 'fay', password: `wrong-${i}` },
        headers,
      );
      expect(res.status).toBe(401);
    }
    const locked = await new Client(studio).request(
      'POST',
      '/api/auth/login',
      { username: 'fay', password: 'fay-right-password' },
      headers,
    );
    expect(locked.status).toBe(429);
    expect(await errorCode(locked)).toBe('OMNI_STUDIO_RATE_LIMITED');
    const retry = Number(locked.headers.get('retry-after'));
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(15 * 60);
  });

  it('holds the limit when guesses arrive in parallel', async () => {
    await studio.addUser('gus', 'gus-right-password');
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        new Client(studio).request(
          'POST',
          '/api/auth/login',
          { username: 'gus', password: `guess-${i}` },
          { 'cf-connecting-ip': `198.51.100.${i}` },
        ),
      ),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(7);
  });

  it('a success clears the username count, and an address is limited across usernames', async () => {
    await studio.addUser('hal', 'hal-right-password');
    const ip = { 'cf-connecting-ip': '192.0.2.50' };
    for (let i = 0; i < 4; i++)
      await new Client(studio).request('POST', '/api/auth/login', { username: 'hal', password: 'x' }, ip);
    expect(
      (
        await new Client(studio).request(
          'POST',
          '/api/auth/login',
          { username: 'hal', password: 'hal-right-password' },
          ip,
        )
      ).status,
    ).toBe(200);
    for (let i = 0; i < 4; i++) {
      expect(
        (await new Client(studio).request('POST', '/api/auth/login', { username: `ghost${i}`, password: 'x' }, ip))
          .status,
      ).toBe(401);
    }
    // 8 failures from this address now: the next attempt from it is refused, whatever the username.
    expect(
      (
        await new Client(studio).request(
          'POST',
          '/api/auth/login',
          { username: 'hal', password: 'hal-right-password' },
          ip,
        )
      ).status,
    ).toBe(429);
    expect(
      (
        await new Client(studio).request(
          'POST',
          '/api/auth/login',
          { username: 'hal', password: 'hal-right-password' },
          { 'cf-connecting-ip': '192.0.2.51' },
        )
      ).status,
    ).toBe(200);
  });
});

describe('CSRF', () => {
  it('refuses state-changing requests without the token, with a wrong one, or from another origin', async () => {
    const { client } = await signedIn(studio, 'ivy');
    const body = { messages: [{ role: 'user', content: 'hi' }] };
    const missing = await client.request('POST', '/api/live/sessions', body, { 'x-csrf-token': '' });
    expect(missing.status).toBe(403);
    expect(await errorCode(missing)).toBe('OMNI_STUDIO_CSRF');
    expect((await client.request('POST', '/api/live/sessions', body, { 'x-csrf-token': 'A'.repeat(43) })).status).toBe(
      403,
    );
    expect(
      (await client.request('POST', '/api/llm/chat/completions', body, { origin: 'https://evil.example' })).status,
    ).toBe(403);
    expect((await client.request('POST', '/api/renders', body, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect(studio.ai.runs).toHaveLength(0);
    // The right token from the right origin passes.
    expect((await client.request('POST', '/api/live/sessions', {})).status).toBe(201);
  });

  it('refuses a cross-origin login and a login that is not JSON', async () => {
    await studio.addUser('jo', 'jo-right-password');
    const cross = await new Client(studio).request(
      'POST',
      '/api/auth/login',
      { username: 'jo', password: 'jo-right-password' },
      { origin: 'https://evil.example' },
    );
    expect(cross.status).toBe(403);
    const form = await studio.fetch('/api/auth/login', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'username=jo&password=jo-right-password',
    });
    expect(form.status).toBe(400);
  });

  it('a token from one session does not work with another', async () => {
    const a = await signedIn(studio, 'kim');
    const b = await signedIn(studio, 'lee');
    expect((await a.client.request('POST', '/api/live/sessions', {}, { 'x-csrf-token': b.client.csrf })).status).toBe(
      403,
    );
  });
});
