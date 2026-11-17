/**
 * The hosted agent engine on the local Workers runtime, against a mock
 * platform: minting through the contract, the chat route's per-session key,
 * metering and refusal for the session's user, cue stripping across chunks,
 * and publishing the cues to the session's Durable Object.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAKE_ENGINE_KEY, type LocalStudio, ORIGIN } from '../scripts/local-runtime.ts';
import { type Client, signedIn, start } from './client.ts';

let studio: LocalStudio;
beforeAll(async () => {
  studio = await start({ vars: { STUDIO_HOSTED_MODEL: 'custom' } });
});
afterAll(() => studio.dispose());

type Created = {
  id: string;
  engine: string;
  websocket: string;
  connection?: { url: string; token: string; expiresAt: number };
};

async function hosted(client: Client, body: Record<string, unknown> = {}): Promise<Created> {
  const res = await client.request('POST', '/api/live/sessions', {
    engine: 'hosted',
    title: 'Triangles',
    language: 'en',
    instructions: 'Teach the area of a triangle.',
    ...body,
  });
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as Created;
}

/** The per-session key the studio gave the platform in the last minting request. */
const lastKey = () => {
  const body = studio.engine.requests[studio.engine.requests.length - 1]?.body as { llm: { apiKey: string } };
  return body.llm.apiKey;
};

const chat = (id: string, key: string | null, body: Record<string, unknown>) =>
  studio.fetch(`/api/engine/${id}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key === null ? {} : { authorization: `Bearer ${key}` }) },
    body: JSON.stringify(body),
  });

const ask = (text = 'What is a triangle?') => ({
  model: 'the-platform-model',
  stream: true,
  stream_options: { include_usage: true },
  messages: [
    { role: 'system', content: 'You are a friendly tutor.' },
    { role: 'user', content: text },
  ],
});

/** The content deltas of an SSE chat-completions stream. */
async function contentOf(res: Response): Promise<string> {
  const text = await res.text();
  return text
    .split('\n')
    .filter((l) => l.startsWith('data: ') && l !== 'data: [DONE]')
    .map((l) => JSON.parse(l.slice(6)) as { choices?: { delta?: { content?: string } }[] })
    .map((c) => c.choices?.[0]?.delta?.content ?? '')
    .join('');
}

type Socket = {
  messages: Record<string, unknown>[];
  send(d: unknown): void;
  next(type: string): Promise<Record<string, unknown>>;
  close(): void;
};

async function connect(client: Client, path: string): Promise<Socket> {
  const res = (await studio.mf.dispatchFetch(new URL(path, studio.url).toString(), {
    headers: { upgrade: 'websocket', origin: ORIGIN, cookie: client.cookie },
  })) as unknown as Response & { webSocket: (WebSocket & { accept(): void }) | null };
  const ws = res.webSocket;
  if (ws === null || ws === undefined) throw new Error(`no socket: ${res.status}`);
  const messages: Record<string, unknown>[] = [];
  ws.addEventListener('message', (e: MessageEvent) => messages.push(JSON.parse(String(e.data))));
  ws.accept();
  return {
    messages,
    send: (d) => ws.send(JSON.stringify(d)),
    async next(type) {
      const end = Date.now() + 5000;
      for (;;) {
        const i = messages.findIndex((m) => m.type === type);
        if (i >= 0) return messages.splice(i, 1)[0] as Record<string, unknown>;
        if (Date.now() > end) throw new Error(`no ${type}; got ${JSON.stringify(messages)}`);
        await new Promise((r) => setTimeout(r, 25));
      }
    },
    close: () => ws.close(1000, 'done'),
  };
}

/** Wait until the socket has received events up to a `reply-end`, and return them in order. */
async function replyEvents(ws: Socket): Promise<Record<string, unknown>[]> {
  const end = Date.now() + 5000;
  while (!ws.messages.some((m) => m.type === 'reply-end')) {
    if (Date.now() > end) throw new Error(`no reply-end; got ${JSON.stringify(ws.messages)}`);
    await new Promise((r) => setTimeout(r, 25));
  }
  return ws.messages.splice(0).filter((m) => ['say', 'cue', 'reply-end', 'blocked'].includes(String(m.type)));
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

describe('hosted agent engine', () => {
  it('mints a session through the contract and gives the page only what it needs to join', async () => {
    const { client, id: userId } = await signedIn(studio, 'h1');
    const before = studio.engine.requests.length;
    const created = await hosted(client, { language: 'ar', voice: 'voice-7' });
    expect(created.engine).toBe('hosted');
    expect(created.connection).toMatchObject({
      url: 'wss://room.engine.test',
      token: expect.stringMatching(/^join-token-/),
    });
    expect(studio.engine.requests).toHaveLength(before + 1);
    const minted = studio.engine.requests.at(-1) as (typeof studio.engine.requests)[number];
    expect(minted).toMatchObject({ method: 'POST', path: '/v1/sessions' });
    expect(minted.headers.authorization).toBe(`Bearer ${FAKE_ENGINE_KEY}`);
    const body = minted.body as {
      llm: { baseUrl: string; apiKey: string; extraBody: Record<string, unknown> };
      tools: { type: string; function: { name: string; parameters: unknown } }[];
      language: string;
      voice: string;
      instructions: string;
    };
    expect(body.llm.baseUrl).toBe(`${ORIGIN}/api/engine/${created.id}`);
    expect(body.llm.apiKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.llm.extraBody).toEqual({ omni_session: created.id, omni_effort: 'minimal', omni_lang: 'ar' });
    expect(body.tools.map((t) => [t.type, t.function.name])).toEqual([
      ['function', 'scene_state'],
      ['function', 'snapshot'],
      ['function', 'goto_step'],
      ['function', 'reset_board'],
    ]);
    expect(body).toMatchObject({ language: 'ar', voice: 'voice-7', instructions: 'Teach the area of a triangle.' });
    // The page never sees the chat key or the engine key, and D1 keeps only the key's hash.
    const page = JSON.stringify(created);
    expect(page).not.toContain(body.llm.apiKey);
    expect(page).not.toContain(FAKE_ENGINE_KEY);
    const row = await studio.db
      .prepare('SELECT * FROM live_sessions WHERE id = ?1')
      .bind(created.id)
      .first<Record<string, unknown>>();
    expect(row).toMatchObject({ user_id: userId, engine: 'hosted', engine_session: 'call-1' });
    expect(row?.engine_key_hash).toBe(await sha256Hex(body.llm.apiKey));
    expect(JSON.stringify(row)).not.toContain(body.llm.apiKey);
    // Omni's own engine still mints nothing.
    const omni = await client.request('POST', '/api/live/sessions', { title: 'Plain' });
    expect(((await omni.json()) as Created).engine).toBe('omni');
    expect(studio.engine.requests).toHaveLength(before + 1);
  });

  it('refuses to mint on a platform refusal, a redirect or a broken answer, and stores nothing', async () => {
    const { client, id: userId } = await signedIn(studio, 'h2');
    const cases: [string, Record<string, unknown>][] = [
      ['refuse', { status: 429, reason: 'refused', code: 'quota_exceeded' }],
      ['redirect', { status: 307, reason: 'redirect' }],
      ['bad-shape', { reason: 'contract', field: 'url' }],
    ];
    for (const [behaviour, details] of cases) {
      studio.engine.next.push(behaviour as never);
      const res = await client.request('POST', '/api/live/sessions', { engine: 'hosted' });
      expect(res.status, behaviour).toBe(502);
      const error = ((await res.json()) as { error: { code: string; details: Record<string, unknown> } }).error;
      expect(error.code).toBe('OMNI_STUDIO_ENGINE');
      expect(error.details).toMatchObject(details);
    }
    const bad = await client.request('POST', '/api/live/sessions', { engine: 'hosted', language: 'not a tag!' });
    expect(bad.status).toBe(400);
    const rows = await studio.db
      .prepare('SELECT COUNT(*) AS n FROM live_sessions WHERE user_id = ?1')
      .bind(userId)
      .first();
    expect(rows).toEqual({ n: 0 });
  });

  it('checks the per-session key on the chat route', async () => {
    const a = await signedIn(studio, 'h3');
    const b = await signedIn(studio, 'h4');
    const one = await hosted(a.client);
    const keyOne = lastKey();
    const two = await hosted(b.client);
    const keyTwo = lastKey();
    const plain = (await (await a.client.request('POST', '/api/live/sessions', {})).json()) as Created;
    const code = async (res: Response) => [res.status, ((await res.json()) as { error: { code: string } }).error.code];
    expect(await code(await chat(one.id, null, ask()))).toEqual([401, 'OMNI_STUDIO_UNAUTHENTICATED']);
    expect(await code(await chat(one.id, `${keyOne}x`, ask()))).toEqual([401, 'OMNI_STUDIO_UNAUTHENTICATED']);
    expect(await code(await chat(one.id, keyTwo, ask()))).toEqual([401, 'OMNI_STUDIO_UNAUTHENTICATED']);
    expect(await code(await chat('f'.repeat(32), keyOne, ask()))).toEqual([404, 'OMNI_STUDIO_NOT_FOUND']);
    expect(await code(await chat(plain.id, keyOne, ask()))).toEqual([404, 'OMNI_STUDIO_NOT_FOUND']);
    expect(await code(await chat(one.id, keyOne, { ...ask(), extra_body: { omni_session: two.id } }))).toEqual([
      401,
      'OMNI_STUDIO_UNAUTHENTICATED',
    ]);
    // A platform-named extra body field is read the same way.
    expect(await code(await chat(one.id, keyOne, { ...ask(), platform_extra_body: { omni_session: two.id } }))).toEqual(
      [401, 'OMNI_STUDIO_UNAUTHENTICATED'],
    );
    const runs = studio.ai.runs.length;
    const ok = await chat(one.id, keyOne, ask());
    expect(ok.status).toBe(200);
    expect(await contentOf(ok)).toBe('Hello from the fake model.');
    expect(studio.ai.runs.length).toBe(runs + 1);
    await studio.db.prepare('UPDATE live_sessions SET expires_at = 1 WHERE id = ?1').bind(one.id).run();
    expect(await code(await chat(one.id, keyOne, ask()))).toEqual([410, 'OMNI_STUDIO_SESSION_ENDED']);
  });

  it('gives the model the scene, strips cues split across chunks, publishes them, and meters the call', async () => {
    const { client, id: userId } = await signedIn(studio, 'h5');
    const live = await hosted(client);
    const key = lastKey();
    const ws = await connect(client, live.websocket);
    await ws.next('hello');
    ws.send({
      type: 'summary',
      summary: { width: 1280, height: 720, time: 0, nodes: [{ id: 'tri-from-page', type: 'path', visible: false }] },
    });
    await ws.next('summary-saved');
    studio.ai.queue({
      text: ['Here is a {sh', 'ow tri}tri', 'angle. It has {pulse t', 'ri}three sides.'],
      usage: { input: 3000, output: 200 },
    });
    const res = await chat(live.id, key, { ...ask(), extra_body: { omni_session: live.id } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/);
    const spoken = await contentOf(res);
    expect(spoken).toBe('Here is a triangle. It has three sides.');
    // What the page receives, in order: the spoken text with offsets, the cues at their offsets, the end.
    const events = await replyEvents(ws);
    const reply = events[0]?.reply;
    expect(typeof reply).toBe('string');
    for (const e of events) expect(e.reply).toBe(reply);
    expect(
      events
        .filter((e) => e.type === 'say')
        .map((e) => e.text)
        .join(''),
    ).toBe(spoken);
    expect(events.filter((e) => e.type === 'cue').map((e) => [e.verb, e.args, e.offset, e.edge])).toEqual([
      ['show', ['tri'], 10, 'start'],
      ['pulse', ['tri'], 27, 'start'],
    ]);
    expect(events.at(-1)).toMatchObject({ type: 'reply-end', length: spoken.length });
    const seqs = events.map((e) => e.seq as number);
    expect([...seqs].sort((x, y) => x - y)).toEqual(seqs);
    // The model got the cue card with the page's scene, the platform's own instructions, Ember at minimal effort.
    const run = studio.ai.runs.at(-1) as (typeof studio.ai.runs)[number];
    expect(run.model).toBe('meta/muse-ember-1.0');
    const inputs = JSON.stringify(run.inputs);
    expect(inputs).toContain('You are a live tutor');
    expect(inputs).toContain('tri-from-page');
    expect(inputs).toContain('You are a friendly tutor.');
    expect(run.inputs.reasoning).toEqual({ effort: 'minimal' });
    expect(run.gateway).toEqual({ id: 'omni' });
    // Metered for the session's user, and the page hears about it.
    const row = await studio.db
      .prepare('SELECT session_id, kind, status, charge_micros FROM budget_ledger WHERE user_id = ?1')
      .bind(userId)
      .first();
    expect(row).toEqual({ session_id: live.id, kind: 'model', status: 'settled', charge_micros: 400 });
    expect(await ws.next('budget')).toMatchObject({ spentUsd: 0.0004, capUsd: 2 });
    // Refused once the budget is spent: nothing reaches the model.
    await studio.db.prepare('UPDATE budget_ledger SET charge_micros = 1999800 WHERE user_id = ?1').bind(userId).run();
    const runs = studio.ai.runs.length;
    const over = await chat(live.id, key, ask('And a square?'));
    expect(over.status).toBe(402);
    const error = ((await over.json()) as { error: { code: string; details: { scope: string } } }).error;
    expect(error).toMatchObject({ code: 'OMNI_STUDIO_BUDGET', details: { scope: 'session' } });
    expect(studio.ai.runs.length).toBe(runs);
    ws.close();
  });

  it('attaches the canvas snapshot that a snapshot tool result names', async () => {
    const { client } = await signedIn(studio, 'h6');
    const live = await hosted(client);
    const key = lastKey();
    const ws = await connect(client, live.websocket);
    await ws.next('hello');
    ws.send({ type: 'snapshot', id: 'snap-1', mime: 'image/jpeg', data: '/9j/AAAA' });
    expect(await ws.next('snapshot-saved')).toMatchObject({ id: 'snap-1' });
    ws.send({ type: 'snapshot', id: 'snap-2', mime: 'text/html', data: 'PGI+' });
    expect(await ws.next('error')).toMatchObject({ code: 'OMNI_STUDIO_BAD_REQUEST' });
    const res = await chat(live.id, key, {
      stream: true,
      messages: [
        { role: 'user', content: 'What do you see on the board?' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: 'call-9', type: 'function', function: { name: 'snapshot', arguments: '{}' } }],
        },
        {
          role: 'tool',
          tool_call_id: 'call-9',
          content: '{"snapshot":"snap-1","source":"canvas","mime":"image/jpeg"}',
        },
      ],
    });
    expect(res.status).toBe(200);
    await res.text();
    const inputs = JSON.stringify(studio.ai.runs.at(-1)?.inputs);
    expect(inputs).toContain('data:image/jpeg;base64,/9j/AAAA');
    expect(inputs).toContain('The snap-1 you asked for');
    ws.close();
  });
});
