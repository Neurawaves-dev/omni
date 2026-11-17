/** The model proxy on the local runtime, against the fake Workers AI binding: metering, clamping, refusals and races. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LocalStudio } from '../scripts/local-runtime.ts';
import { estimateModel, priceRow } from '../src/budget/estimate.ts';
import { type Client, eventually, signedIn, start } from './client.ts';

let studio: LocalStudio;
beforeAll(async () => {
  studio = await start();
});
afterAll(() => studio.dispose());

const MODEL = 'meta/muse-ember-1.0';
type Row = {
  status: string;
  reserved_micros: number;
  actual_micros: number | null;
  charge_micros: number;
  kind: string;
  detail: string;
};
const rows = (userId: string) =>
  studio.db
    .prepare('SELECT * FROM budget_ledger WHERE user_id = ?1 ORDER BY created_at')
    .bind(userId)
    .all<Row>()
    .then((r) => r.results);
const chat = (client: Client, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  client.request('POST', '/api/llm/chat/completions', body, headers);

describe('model proxy', () => {
  it('streams through createChatCompletionsHandler and settles at the reported cost', async () => {
    const { client, id } = await signedIn(studio, 'm1');
    studio.ai.queue({ text: ['Two ', 'sentences.'], usage: { input: 1000, output: 200 } });
    const res = await chat(client, { messages: [{ role: 'user', content: 'Explain a triangle.' }], stream: true });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const text = await res.text();
    expect(text).toContain('"content":"Two "');
    expect(text).toContain('data: [DONE]');
    const [row] = await rows(id);
    // 1000 input tokens at $0.10/M and 200 output at $0.50/M: $0.0002.
    expect(row).toMatchObject({
      kind: 'model',
      detail: MODEL,
      status: 'settled',
      actual_micros: 200,
      charge_micros: 200,
    });
    expect(row?.reserved_micros).toBeGreaterThan(200);
  });

  it('clamps output tokens to the server limit and defaults them when the client sets none', async () => {
    const { client } = await signedIn(studio, 'm2');
    await chat(client, { messages: [{ role: 'user', content: 'a' }], max_tokens: 1_000_000 });
    await chat(client, { messages: [{ role: 'user', content: 'b' }] });
    const [big, none] = studio.ai.runs.slice(-2);
    expect(big?.inputs.max_output_tokens).toBe(2048);
    expect(none?.inputs.max_output_tokens).toBe(1024);
    expect(big?.gateway).toEqual({ id: 'omni' });
  });

  it('refuses a call over the user limit with 402 before the model is called', async () => {
    const { client } = await signedIn(studio, 'm3', { capUsd: 0.0001 });
    const before = studio.ai.runs.length;
    const res = await chat(client, { messages: [{ role: 'user', content: 'hello' }] });
    expect(res.status).toBe(402);
    const body = (await res.json()) as {
      error: { code: string; type: string; details: { scope: string; capUsd: number } };
    };
    expect(body.error).toMatchObject({
      code: 'OMNI_STUDIO_BUDGET',
      type: 'insufficient_quota',
      details: { scope: 'user', capUsd: 0.0001 },
    });
    expect(studio.ai.runs.length).toBe(before);
  });

  it('refuses a model outside the allowlist and anonymous calls, without calling the model', async () => {
    const { client } = await signedIn(studio, 'm4');
    const before = studio.ai.runs.length;
    const wrong = await chat(client, { model: '@cf/some/other-model', messages: [{ role: 'user', content: 'x' }] });
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as { error: { code: string } }).error.code).toBe('OMNI_STUDIO_MODEL_NOT_ALLOWED');
    const anon = await studio.fetch('/api/llm/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'x' }] }),
    });
    expect(anon.status).toBe(401);
    expect(studio.ai.runs.length).toBe(before);
  });

  it('charges nothing when the provider refuses, and keeps the reservation when the cost is unknown', async () => {
    const { client, id } = await signedIn(studio, 'm5');
    studio.ai.queue({ status: 429 }, { status: 500 });
    expect((await chat(client, { messages: [{ role: 'user', content: 'x' }] })).status).toBe(429);
    expect((await chat(client, { messages: [{ role: 'user', content: 'y' }] })).status).toBe(502);
    const [limited, failed] = await rows(id);
    expect(limited).toMatchObject({ status: 'settled', actual_micros: 0, charge_micros: 0 });
    expect(failed?.status).toBe('settled');
    expect(failed?.actual_micros).toBeNull();
    expect(failed?.charge_micros).toBe(failed?.reserved_micros);
  });

  it('keeps the reservation of a stream the client abandons', async () => {
    const { client, id } = await signedIn(studio, 'm6');
    studio.ai.queue({ text: ['partial'], hang: true });
    const res = await chat(client, { messages: [{ role: 'user', content: 'x' }], stream: true });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    await reader.cancel();
    // The call settles once the stream ends; its cost is unknown, so the whole reservation is charged.
    await eventually(async () => (await rows(id))[0]?.status === 'settled');
    const [row] = await rows(id);
    expect(row?.charge_micros).toBe(row?.reserved_micros);
  });

  it('lets only as many racing calls through as the last of the budget covers', async () => {
    const estimate = estimateModel(
      { model: MODEL, messages: [{ role: 'user', content: 'race' }] },
      priceRow(MODEL),
      1024,
    ).micros;
    const { client, id } = await signedIn(studio, 'm7', { capUsd: (3 * estimate + estimate / 2) / 1e6 });
    // Slow replies hold every reservation until all calls have tried to reserve.
    for (let i = 0; i < 8; i++) studio.ai.queue({ text: ['ok'], usage: { input: 5, output: 1 }, delayMs: 150 });
    const results = await Promise.all(
      Array.from({ length: 8 }, () => chat(client, { messages: [{ role: 'user', content: 'race' }] })),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 200, 402, 402, 402, 402, 402]);
    const settled = await rows(id);
    expect(settled).toHaveLength(3);
    expect(settled.every((r) => r.status === 'settled')).toBe(true);
    studio.ai.replies.length = 0;
  });
});
