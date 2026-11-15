import { describe, expect, it } from 'vitest';
import { cueStripper } from '../../test/support/cue-stripper.ts';
import { APIError, accumulate, type FetchFn, OpenAiShapedClient } from '../../test/support/openai-client.ts';
import { serve } from '../../test/support/serve.ts';
import { type FakeReply, fakeLlm } from '../providers/fake.ts';
import { openaiCompatible } from '../providers/openai-compatible.ts';
import type { LlmProvider, LlmRequest, StreamEvent } from '../types.ts';
import { type ChatCompletionsHooks, createChatCompletionsHandler } from './handler.ts';

const fixed = { now: () => 1_700_000_000_000, id: () => 'abc123' };

function inProcess(handler: (r: Request) => Promise<Response>): FetchFn {
  return (url, init) => handler(new Request(url, init));
}

function setup(script: FakeReply[] | ((r: never) => FakeReply), hooks: ChatCompletionsHooks = {}, options = {}) {
  const fake = fakeLlm({ script: script as never, chunkSize: 4 });
  const handler = createChatCompletionsHandler(fake, hooks, { ...fixed, ...options });
  const client = new OpenAiShapedClient({
    baseURL: 'http://omni.test/v1',
    apiKey: 'sk-client-key-not-checked',
    fetch: inProcess(handler),
  });
  return { fake, handler, client };
}

describe('createChatCompletionsHandler', () => {
  it('streams OpenAI-shaped chunks: role, content deltas, finish, usage on request, [DONE]', async () => {
    const { client } = setup([
      {
        text: 'Hello from Omni.',
        usage: { inputTokens: 12, outputTokens: 5, cachedInputTokens: 2, reasoningTokens: 1 },
      },
    ]);
    const stream = await client.chat.completions.create({
      model: 'any',
      stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: 'user', content: 'hi' }],
    });
    const raw: unknown[] = [];
    const seen = await accumulate(
      (async function* () {
        for await (const chunk of stream) {
          raw.push(chunk);
          yield chunk;
        }
      })(),
    );
    expect(seen.content).toBe('Hello from Omni.');
    expect(seen.roles).toEqual(['assistant']);
    expect(seen.finishReason).toBe('stop');
    expect(seen.usage).toEqual({
      prompt_tokens: 12,
      completion_tokens: 5,
      total_tokens: 17,
      prompt_tokens_details: { cached_tokens: 2 },
      completion_tokens_details: { reasoning_tokens: 1 },
    });
    expect(seen.chunks).toBeGreaterThan(4);
    expect(raw[0]).toMatchObject({
      id: 'chatcmpl-abc123',
      object: 'chat.completion.chunk',
      created: 1_700_000_000,
      model: 'any',
    });
  });

  it('leaves usage out unless the client asks for it', async () => {
    const { client } = setup([{ text: 'ok' }]);
    const seen = await accumulate(
      await client.chat.completions.create({ model: 'm', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    );
    expect(seen.usage).toBeUndefined();
    expect(seen.content).toBe('ok');
  });

  it('streams tool_calls deltas that an SDK-style accumulator assembles', async () => {
    const { client, fake } = setup([
      {
        toolCalls: [
          { id: 'call_a', name: 'get_weather', arguments: { city: 'Paris' } },
          { id: 'call_b', name: 'get_time', arguments: { tz: 'CET' } },
        ],
      },
    ]);
    const seen = await accumulate(
      await client.chat.completions.create({
        model: 'm',
        stream: true,
        messages: [{ role: 'user', content: 'weather and time?' }],
        tools: [
          {
            type: 'function',
            function: {
              name: 'get_weather',
              description: 'w',
              parameters: { type: 'object', properties: { city: { type: 'string' } } },
            },
          },
          { type: 'function', function: { name: 'get_time' } },
        ],
        tool_choice: 'auto',
      }),
    );
    expect(seen.toolCalls.map((c) => ({ ...c, arguments: JSON.parse(c.arguments) }))).toEqual([
      { id: 'call_a', name: 'get_weather', arguments: { city: 'Paris' } },
      { id: 'call_b', name: 'get_time', arguments: { tz: 'CET' } },
    ]);
    expect(seen.finishReason).toBe('tool_calls');
    expect(fake.requests[0]?.tools.map((t) => t.name)).toEqual(['get_weather', 'get_time']);
  });

  it('runs both hooks, in order, and ignores unknown body fields', async () => {
    const order: string[] = [];
    const removed: string[] = [];
    const seenCtx: { extra?: unknown; header?: string | null; model?: string } = {};
    const { client, fake } = setup(
      // The model "speaks" cues; the token {show tri} arrives split across chunks of 4 characters.
      [{ text: 'A triangle has {show tri}three sides{glow tri @end}. Done.' }],
      {
        beforeCall: (ctx) => {
          order.push('beforeCall');
          seenCtx.extra = ctx.extra;
          seenCtx.header = ctx.http.headers.get('x-session');
          seenCtx.model = ctx.request.model;
          return { ...ctx.request, system: `${ctx.request.system ?? ''}Scene: one triangle.`.trim() };
        },
        filterText: () => {
          order.push('filterText');
          return cueStripper(removed);
        },
      },
    );
    const res = await client.chat.completions.create({
      model: 'm',
      stream: true,
      messages: [
        { role: 'system', content: 'You are a tutor.' },
        { role: 'user', content: 'Explain triangles' },
      ],
      user: 'u-1',
      extra_body: { session: 's-9', mode: 'lesson' },
      some_future_field: { nested: [1, 2, 3] },
      metadata: { a: 1 },
    });
    const seen = await accumulate(res);
    expect(seen.content).toBe('A triangle has three sides. Done.');
    expect(removed).toEqual(['{show tri}', '{glow tri @end}']);
    expect(order).toEqual(['beforeCall', 'filterText']);
    expect(seenCtx).toMatchObject({ extra: { session: 's-9', mode: 'lesson' }, model: 'm' });
    const sent = fake.requests[0];
    expect(sent?.system).toBe('Scene: one triangle.\n\nYou are a tutor.');
    expect(sent?.messages).toEqual([{ role: 'user', content: 'Explain triangles' }]);
  });

  it('gives hooks the fields that are not chat-completions fields when there is no extra_body', async () => {
    let extra: unknown;
    const { client } = setup([{ text: 'ok' }], {
      beforeCall: (ctx) => {
        extra = ctx.extra;
        return undefined;
      },
    });
    await accumulate(
      await client.chat.completions.create({
        model: 'm',
        stream: true,
        messages: [{ role: 'user', content: 'x' }],
        session_id: 'abc',
        temperature: 0.2,
      }),
    );
    expect(extra).toEqual({ session_id: 'abc' });
  });

  it('flushes a filter that still holds text at the end of the stream', async () => {
    const { client } = setup([{ text: 'price is {5 dollars' }], { filterText: () => cueStripper() });
    const seen = await accumulate(
      await client.chat.completions.create({ model: 'm', stream: true, messages: [{ role: 'user', content: 'x' }] }),
    );
    expect(seen.content).toBe('price is {5 dollars');
  });

  it('answers a plain call with a chat.completion object, filtered and with usage', async () => {
    const { client } = setup([{ text: 'one {cue}two', usage: { inputTokens: 3, outputTokens: 2 } }], {
      filterText: () => cueStripper(),
    });
    const body = (await client.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: 'x' }] })) as {
      object: string;
      choices: { message: { role: string; content: string }; finish_reason: string }[];
      usage: { total_tokens: number };
    };
    expect(body.object).toBe('chat.completion');
    expect(body.choices[0]).toMatchObject({
      message: { role: 'assistant', content: 'one two' },
      finish_reason: 'stop',
    });
    expect(body.usage.total_tokens).toBe(5);
  });

  it('maps request fields: system and developer, parts, effort, schema, stop, token limits', async () => {
    const { client, fake } = setup([{ text: '{"a":1}' }]);
    await client.chat.completions.create({
      model: 'm',
      messages: [
        { role: 'developer', content: 'Rules.' },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Look' },
            { type: 'image_url', image_url: { url: 'https://example.test/a.png' } },
            { type: 'input_audio', input_audio: { data: 'UklGRg==', format: 'wav' } },
            { type: 'video_url', video_url: { url: 'https://example.test/v.mp4' } },
          ],
        },
      ],
      reasoning_effort: 'none',
      response_format: { type: 'json_schema', json_schema: { name: 'a', schema: { type: 'object' }, strict: true } },
      stop: 'END',
      max_completion_tokens: 99,
      temperature: 0.5,
      top_p: 0.9,
      seed: 3,
    });
    const r = fake.requests[0];
    expect(r).toMatchObject({
      system: 'Rules.',
      effort: 'minimal',
      maxOutputTokens: 99,
      temperature: 0.5,
      topP: 0.9,
      seed: 3,
      stop: ['END'],
    });
    expect(r?.schema).toMatchObject({ name: 'a', schema: { type: 'object' }, strict: true });
    expect(r?.messages[0]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: 'Look' },
        { type: 'image', url: 'https://example.test/a.png' },
        { type: 'audio', data: 'UklGRg==', mime: 'audio/wav' },
        { type: 'video', url: 'https://example.test/v.mp4' },
      ],
    });
  });

  it('uses the model option: fixed, or a function of the requested model', async () => {
    const a = setup([{ text: 'ok' }], {}, { model: 'meta/muse-ember-1.0' });
    await a.client.chat.completions.create({ model: 'client-said-this', messages: [{ role: 'user', content: 'x' }] });
    expect(a.fake.requests[0]?.model).toBe('meta/muse-ember-1.0');
    const b = setup(
      [{ text: 'ok' }],
      {},
      { model: (m: string | undefined) => (m === 'fast' ? 'muse-ember-1.0' : 'muse-spark-1.3') },
    );
    await b.client.chat.completions.create({ model: 'fast', messages: [{ role: 'user', content: 'x' }] });
    expect(b.fake.requests[0]?.model).toBe('muse-ember-1.0');
  });

  describe('errors', () => {
    const user = [{ role: 'user', content: 'hi' }];

    it('answers 400 with an OpenAI-shaped error for a bad body', async () => {
      const { handler } = setup([]);
      const bad = await handler(
        new Request('http://omni.test/v1/chat/completions', { method: 'POST', body: 'not json' }),
      );
      expect(bad.status).toBe(400);
      expect(await bad.json()).toMatchObject({
        error: { type: 'invalid_request_error', code: 'OMNI_LLM_BAD_REQUEST' },
      });
      for (const body of [
        {},
        { model: 'm', messages: [] },
        { model: 'm', messages: [{ role: 'function', content: 'x' }] },
        { model: 'm', messages: user, n: 2 },
        { model: 'm', messages: user, response_format: { type: 'json_object' } },
        { model: 'm', messages: [{ role: 'user', content: [{ type: 'file', file: {} }] }] },
      ]) {
        const res = await handler(
          new Request('http://omni.test/v1/chat/completions', { method: 'POST', body: JSON.stringify(body) }),
        );
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe('OMNI_LLM_BAD_REQUEST');
      }
    });

    it('answers 404 for other paths and 405 for other methods', async () => {
      const { handler } = setup([]);
      expect((await handler(new Request('http://omni.test/v1/models', { method: 'POST', body: '{}' }))).status).toBe(
        404,
      );
      const res = await handler(new Request('http://omni.test/v1/chat/completions', { method: 'GET' }));
      expect(res.status).toBe(405);
      expect(res.headers.get('allow')).toBe('POST');
    });

    it('refuses unsupported input as a 400 before streaming', async () => {
      const fake = fakeLlm({ script: [], capabilities: { vision: false } });
      const client = new OpenAiShapedClient({
        baseURL: 'http://omni.test/v1',
        apiKey: 'k',
        fetch: inProcess(createChatCompletionsHandler(fake)),
      });
      const error = await client.chat.completions
        .create({
          model: 'm',
          stream: true,
          messages: [
            { role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://example.test/a.png' } }] },
          ],
        })
        .catch((e: unknown) => e as APIError);
      expect(error).toBeInstanceOf(APIError);
      expect((error as APIError).status).toBe(400);
      expect((error as APIError).body).toMatchObject({ error: { code: 'OMNI_LLM_UNSUPPORTED' } });
    });

    it('answers 502 for a provider failure and 429 with Retry-After for a rate limit, without leaking the key', async () => {
      const secret = 'zq9-upstream-secret-1c2d3e4f';
      const upstream = openaiCompatible({
        baseUrl: 'http://127.0.0.1:9/v1',
        apiKey: secret,
        fetch: async () =>
          new Response(JSON.stringify({ error: { message: `Incorrect key ${secret}` } }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
          }),
      });
      const res = await createChatCompletionsHandler(upstream)(
        new Request('http://omni.test/v1/chat/completions', {
          method: 'POST',
          body: JSON.stringify({ model: 'm', stream: true, messages: user }),
        }),
      );
      expect(res.status).toBe(502);
      const text = JSON.stringify(await res.json());
      expect(text).toContain('OMNI_LLM_AUTH');
      expect(text).not.toContain(secret);
      const failing = fakeLlm({ script: [] });
      const limited: LlmProvider = {
        id: 'limited',
        capabilities: failing.capabilities,
        // biome-ignore lint/correctness/useYield: fails before yielding
        async *stream() {
          const { llmError } = await import('../errors.ts');
          throw llmError('OMNI_LLM_RATE_LIMITED', 'slow down', { details: { retryAfterSeconds: 9 } });
        },
        complete: failing.complete,
      };
      const r2 = await createChatCompletionsHandler(limited)(
        new Request('http://omni.test/v1/chat/completions', {
          method: 'POST',
          body: JSON.stringify({ model: 'm', messages: user }),
        }),
      );
      expect(r2.status).toBe(429);
      expect(r2.headers.get('retry-after')).toBe('9');
    });

    it('ends a stream that fails midway with an error frame and [DONE]', async () => {
      const { client } = setup([{ text: 'partial answer', error: new Error('cut') }]);
      const stream = await client.chat.completions.create({ model: 'm', stream: true, messages: user });
      const seen: string[] = [];
      const error = await (async () => {
        try {
          for await (const c of stream) seen.push(c.choices[0]?.delta.content ?? '');
        } catch (e) {
          return e as APIError;
        }
        return undefined;
      })();
      expect(seen.join('')).toBe('partial answer');
      expect(error).toBeInstanceOf(APIError);
      expect(error?.body).toMatchObject({ error: { code: 'OMNI_LLM_PROVIDER' } });
    });

    it('answers 500 OMNI_LLM_HOOK when a hook throws', async () => {
      const { handler } = setup([{ text: 'x' }], {
        beforeCall: () => {
          throw new Error('hook bug');
        },
      });
      const res = await handler(
        new Request('http://omni.test/v1/chat/completions', {
          method: 'POST',
          body: JSON.stringify({ model: 'm', messages: user }),
        }),
      );
      expect(res.status).toBe(500);
      expect(await res.json()).toMatchObject({ error: { code: 'OMNI_LLM_HOOK' } });
    });
  });

  it('streams over a real socket and cancels the upstream call when the client disconnects', async () => {
    let upstreamClosed = false;
    const provider: LlmProvider = {
      id: 'tracked',
      capabilities: fakeLlm({ script: [] }).capabilities,
      async *stream(request: LlmRequest): AsyncGenerator<StreamEvent, void, undefined> {
        try {
          yield { type: 'text', text: 'first ' };
          yield { type: 'text', text: 'second ' };
          // Like a real provider's request, this ends only when the signal says so.
          await new Promise<void>((resolve) =>
            request.signal?.addEventListener('abort', () => resolve(), { once: true }),
          );
        } finally {
          upstreamClosed = true;
        }
      },
      complete: () => Promise.reject(new Error('unused')),
    };
    const served = await serve(createChatCompletionsHandler(provider, {}, fixed));
    try {
      const client = new OpenAiShapedClient({
        baseURL: `${served.url}/v1`,
        apiKey: 'k',
        fetch: (url, init) => fetch(url, init),
      });
      const stream = await client.chat.completions.create({
        model: 'm',
        stream: true,
        messages: [{ role: 'user', content: 'x' }],
      });
      let text = '';
      for await (const chunk of stream) {
        text += chunk.choices[0]?.delta.content ?? '';
        if (text.includes('second')) break;
      }
      await stream.cancel();
      const end = performance.now() + 3000;
      while (!upstreamClosed && performance.now() < end) await new Promise((r) => setTimeout(r, 10));
      expect(text).toBe('first second ');
      expect(upstreamClosed).toBe(true);
    } finally {
      await served.stop();
    }
  });

  it('streams a full reply over a real socket', async () => {
    const fake = fakeLlm({ script: [{ text: 'Over the wire, in small pieces.' }], chunkSize: 3 });
    const served = await serve(createChatCompletionsHandler(fake, { filterText: () => cueStripper() }));
    try {
      const client = new OpenAiShapedClient({
        baseURL: `${served.url}/v1`,
        apiKey: 'k',
        fetch: (url, init) => fetch(url, init),
      });
      const seen = await accumulate(
        await client.chat.completions.create({ model: 'm', stream: true, messages: [{ role: 'user', content: 'x' }] }),
      );
      expect(seen.content).toBe('Over the wire, in small pieces.');
      expect(seen.finishReason).toBe('stop');
    } finally {
      await served.stop();
    }
  });
});
