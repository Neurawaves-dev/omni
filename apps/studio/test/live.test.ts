/** Live sessions on the local runtime: creation, the Durable Object's WebSocket, published cue events, replay and the budget meter. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type LocalStudio, ORIGIN } from '../scripts/local-runtime.ts';
import type { LiveEvent } from '../src/live/session.ts';
import { type Client, eventually, signedIn, start } from './client.ts';

let studio: LocalStudio;
beforeAll(async () => {
  studio = await start();
});
afterAll(() => studio.dispose());

type Created = { id: string; websocket: string; expiresAt: number; header: string };

async function createLive(client: Client): Promise<Created> {
  const res = await client.request('POST', '/api/live/sessions', { title: 'Triangles' });
  expect(res.status).toBe(201);
  return (await res.json()) as Created;
}

type Socket = {
  messages: Record<string, unknown>[];
  send(data: unknown): void;
  next(type: string): Promise<Record<string, unknown>>;
  close(): void;
};

type Refused = { refused: number };

async function connect(client: Client, path: string, headers: Record<string, string> = {}): Promise<Socket | Refused> {
  const res = (await studio.mf.dispatchFetch(new URL(path, studio.url).toString(), {
    headers: { upgrade: 'websocket', origin: ORIGIN, cookie: client.cookie, ...headers },
  })) as unknown as Response & { webSocket: WebSocket | null };
  if (res.webSocket === null || res.webSocket === undefined) return { refused: res.status };
  const ws = res.webSocket as WebSocket & { accept(): void };
  const messages: Record<string, unknown>[] = [];
  const waiters: (() => void)[] = [];
  ws.addEventListener('message', (e: MessageEvent) => {
    messages.push(JSON.parse(String(e.data)) as Record<string, unknown>);
    for (const w of waiters.splice(0)) w();
  });
  ws.accept();
  return {
    messages,
    send: (data) => ws.send(JSON.stringify(data)),
    async next(type) {
      const end = Date.now() + 5000;
      for (;;) {
        const found = messages.find((m) => m.type === type);
        if (found !== undefined) {
          messages.splice(messages.indexOf(found), 1);
          return found;
        }
        if (Date.now() > end) throw new Error(`no ${type} message; got ${JSON.stringify(messages)}`);
        await new Promise<void>((r) => {
          waiters.push(r);
          setTimeout(r, 100);
        });
      }
    },
    close: () => ws.close(1000, 'done'),
  };
}

async function liveStub(id: string) {
  const ns = await studio.mf.getDurableObjectNamespace('LIVE', 'studio');
  return ns.get(ns.idFromName(id)) as unknown as {
    publish(e: LiveEvent[]): Promise<number[]>;
    summary(): Promise<unknown>;
  };
}

describe('live sessions', () => {
  it('creates a session and opens its WebSocket with a hello and the budget', async () => {
    const { client } = await signedIn(studio, 'l1');
    const live = await createLive(client);
    expect(live.id).toMatch(/^[0-9a-f]{32}$/);
    expect(live.websocket).toBe(`/api/live/sessions/${live.id}/ws`);
    const ws = await connect(client, live.websocket);
    if ('refused' in ws) throw new Error(`no socket: ${ws.refused}`);
    const hello = await ws.next('hello');
    expect(hello).toMatchObject({ session: live.id, seq: 0, budget: { spentUsd: 0, capUsd: 2, remainingUsd: 2 } });
    ws.send({ type: 'ping' });
    await ws.next('pong');
    ws.close();
  });

  it('delivers published cue events in order, stores the page summary, and replays after a reconnect', async () => {
    const { client } = await signedIn(studio, 'l2');
    const live = await createLive(client);
    const ws = await connect(client, live.websocket);
    if ('refused' in ws) throw new Error(`no socket: ${ws.refused}`);
    await ws.next('hello');
    ws.send({ type: 'summary', summary: { width: 1280, height: 720, nodes: [{ id: 'tri' }] } });
    await ws.next('summary-saved');
    const stub = await liveStub(live.id);
    expect(await stub.summary()).toEqual({ width: 1280, height: 720, nodes: [{ id: 'tri' }] });
    const seqs = await stub.publish([
      { type: 'cue', verb: 'show', args: ['tri'], offset: 12 },
      { type: 'cue', verb: 'write', args: ['eq'], offset: 40 },
    ]);
    expect(seqs).toEqual([1, 2]);
    expect(await ws.next('cue')).toMatchObject({ seq: 1, verb: 'show', offset: 12 });
    expect(await ws.next('cue')).toMatchObject({ seq: 2, verb: 'write' });
    ws.close();
    await stub.publish([{ type: 'cue', verb: 'pulse', args: ['tri'], offset: 70 }]);
    const again = await connect(client, `${live.websocket}?after=1`);
    if ('refused' in again) throw new Error(`no socket: ${again.refused}`);
    expect(await again.next('hello')).toMatchObject({ seq: 3 });
    expect((await again.next('cue')).seq).toBe(2);
    expect((await again.next('cue')).seq).toBe(3);
    again.close();
  });

  it('refuses a socket without the studio Origin, without a session, or for another user’s session', async () => {
    const a = await signedIn(studio, 'l3');
    const b = await signedIn(studio, 'l4');
    const live = await createLive(a.client);
    const noOrigin = await studio.mf.dispatchFetch(new URL(live.websocket, studio.url).toString(), {
      headers: { upgrade: 'websocket', cookie: a.client.cookie },
    });
    expect(noOrigin.status).toBe(403);
    const evil = await connect(a.client, live.websocket, { origin: 'https://evil.example' });
    expect(evil).toEqual({ refused: 403 });
    const anon = await studio.mf.dispatchFetch(new URL(live.websocket, studio.url).toString(), {
      headers: { upgrade: 'websocket', origin: ORIGIN },
    });
    expect(anon.status).toBe(401);
    const other = await connect(b.client, live.websocket);
    expect(other).toEqual({ refused: 404 });
    expect((await b.client.request('GET', `/api/live/sessions/${live.id}`)).status).toBe(404);
  });

  it('charges model calls to the session, enforces its limit and pushes the meter to the page', async () => {
    const { client, id } = await signedIn(studio, 'l5');
    const live = await createLive(client);
    const ws = await connect(client, live.websocket);
    if ('refused' in ws) throw new Error(`no socket: ${ws.refused}`);
    await ws.next('hello');
    studio.ai.queue({ text: ['ok'], usage: { input: 2000, output: 1000 } });
    const res = await client.request(
      'POST',
      '/api/llm/chat/completions',
      { messages: [{ role: 'user', content: 'hi' }] },
      { 'x-omni-live-session': live.id },
    );
    expect(res.status).toBe(200);
    const row = await studio.db
      .prepare('SELECT session_id, charge_micros FROM budget_ledger WHERE user_id = ?1')
      .bind(id)
      .first();
    expect(row).toEqual({ session_id: live.id, charge_micros: 700 });
    expect(await ws.next('budget')).toMatchObject({ spentUsd: 0.0007, capUsd: 2 });
    await eventually(async () => {
      const info = (await (await client.request('GET', `/api/live/sessions/${live.id}`)).json()) as {
        budget: { spentUsd: number };
      };
      return info.budget.spentUsd === 0.0007;
    });
    const budget = (await (await client.request('GET', `/api/budget?session=${live.id}`)).json()) as {
      session: { spentUsd: number };
    };
    expect(budget.session.spentUsd).toBe(0.0007);
    // The session limit: one call may not reserve more than the session has left.
    await studio.db.prepare('UPDATE budget_ledger SET charge_micros = 1999800 WHERE user_id = ?1').bind(id).run();
    const over = await client.request(
      'POST',
      '/api/llm/chat/completions',
      { messages: [{ role: 'user', content: 'hi' }] },
      { 'x-omni-live-session': live.id },
    );
    expect(over.status).toBe(402);
    expect(((await over.json()) as { error: { details: { scope: string } } }).error.details.scope).toBe('session');
    ws.close();
  });

  it('refuses calls for an unknown or expired session', async () => {
    const { client } = await signedIn(studio, 'l6');
    const live = await createLive(client);
    const body = { messages: [{ role: 'user', content: 'hi' }] };
    expect(
      (await client.request('POST', '/api/llm/chat/completions', body, { 'x-omni-live-session': 'f'.repeat(32) }))
        .status,
    ).toBe(404);
    await studio.db.prepare('UPDATE live_sessions SET expires_at = 1 WHERE id = ?1').bind(live.id).run();
    const ended = await client.request('POST', '/api/llm/chat/completions', body, { 'x-omni-live-session': live.id });
    expect(ended.status).toBe(410);
    expect(((await ended.json()) as { error: { code: string } }).error.code).toBe('OMNI_STUDIO_SESSION_ENDED');
  });
});
