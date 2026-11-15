/** A signed-in browser stand-in for the tests: it keeps the session cookie and the CSRF token. */
import { type LocalOptions, type LocalStudio, ORIGIN, startLocalStudio } from '../scripts/local-runtime.ts';

export const start = (options: LocalOptions = {}) => startLocalStudio({ prebuilt: true, ...options });

export class Client {
  cookie = '';
  csrf = '';
  readonly studio: LocalStudio;

  constructor(studio: LocalStudio) {
    this.studio = studio;
  }

  request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const h: Record<string, string> = { origin: ORIGIN, ...headers };
    if (this.cookie !== '') h.cookie = this.cookie;
    if (this.csrf !== '' && method !== 'GET') h['x-csrf-token'] ??= this.csrf;
    let payload: BodyInit | undefined;
    if (body instanceof Uint8Array) payload = body as Uint8Array<ArrayBuffer>;
    else if (body !== undefined) {
      payload = JSON.stringify(body);
      h['content-type'] ??= 'application/json';
    }
    return this.studio.fetch(path, { method, headers: h, ...(payload === undefined ? {} : { body: payload }) });
  }

  async login(username: string, password: string): Promise<Response> {
    const res = await this.request('POST', '/api/auth/login', { username, password });
    const set = res.headers.get('set-cookie');
    if (res.ok && set !== null) {
      this.cookie = set.split(';')[0] ?? '';
      this.csrf = ((await res.clone().json()) as { csrf: string }).csrf;
    }
    return res;
  }
}

/** A signed-in client for a new user. */
export async function signedIn(
  studio: LocalStudio,
  username: string,
  options: { capUsd?: number; role?: 'judge' | 'owner' } = {},
) {
  const password = `pw-${username}-correct-horse`;
  const id = await studio.addUser(username, password, options);
  const client = new Client(studio);
  const res = await client.login(username, password);
  if (!res.ok) throw new Error(`login failed: ${res.status} ${await res.text()}`);
  return { client, id, password };
}

/** Wait until `check` passes (for work the Worker finishes after the response, in waitUntil). */
export async function eventually(check: () => Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await check()) return;
    if (Date.now() > end) throw new Error('condition not reached in time');
    await new Promise((r) => setTimeout(r, 25));
  }
}
