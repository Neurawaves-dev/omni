/**
 * The shared adapter contract suite. `runContract(harness)` registers the same
 * checks for every provider configuration: streaming, completion, tools, tool
 * results, structured output with one repair, effort, media, refusals before
 * anything is sent, HTTP and stream failures, cancellation, and credentials
 * that never reach a message, a detail, a stack or the provider object.
 */
import { inspect } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  completeStructured,
  type LlmRequest,
  type OutputSchema,
  type StreamEvent,
  type ToolSpec,
} from '../../src/index.ts';
import type { MockReply } from '../support/encoders.ts';
import { type Harness, type Running, USAGE } from './harnesses.ts';

const WEATHER: ToolSpec = {
  name: 'get_weather',
  description: 'Weather for a city',
  parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
};

const SCHEMA: OutputSchema = {
  name: 'weather',
  schema: {
    type: 'object',
    properties: { city: { type: 'string' }, temp: { type: 'number' } },
    required: ['city', 'temp'],
    additionalProperties: false,
  },
};

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WAV = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00]);

/** Everything an error shows: message, JSON, stack, cause, and Node's inspection of it. */
export function errorText(error: unknown): string {
  const e = error as { message?: string; stack?: string; cause?: unknown; toJSON?: () => unknown };
  return [
    e.message,
    e.stack,
    JSON.stringify(e.toJSON?.() ?? {}),
    String(e.cause ?? ''),
    inspect(error, { depth: 8 }),
  ].join('\n');
}

async function events(iterable: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const e of iterable) out.push(e);
  return out;
}

async function rejection(
  promise: Promise<unknown>,
): Promise<{ code: string; message: string; details?: Record<string, unknown> | undefined } & Error> {
  try {
    await promise;
  } catch (error) {
    return error as never;
  }
  throw new Error('expected the call to reject');
}

async function until(check: () => boolean, ms = 2000): Promise<void> {
  const end = performance.now() + ms;
  while (!check() && performance.now() < end) await new Promise((r) => setTimeout(r, 5));
}

export function runContract(h: Harness): void {
  const holdsSecret = h.http;
  const isFake = h.providerId === 'fake';

  describe(h.name, () => {
    let run: Running;
    beforeAll(async () => {
      run = await h.start();
    });
    afterAll(async () => {
      await run.stop();
    });

    const request = (extra: Partial<LlmRequest> = {}): LlmRequest => ({ model: h.model, input: 'Say hello', ...extra });
    const reply = (r: MockReply): MockReply => ({
      usage: { ...USAGE, ...(h.cost.reported === undefined ? {} : { cost: h.cost.reported }) },
      ...r,
    });
    const sent = () => run.views().length;

    it('reports capability flags per model', () => {
      expect(run.provider.id).toBe(h.providerId);
      expect(run.provider.capabilities(h.model)).toMatchObject(h.expectCaps);
    });

    it('streams text deltas, then usage with cost, then the finish reason', async () => {
      const before = sent();
      run.mock.queue(reply({ text: ['Hel', 'lo ', 'wor', 'ld'] }));
      const out = await events(run.provider.stream(request({ maxOutputTokens: 321 })));
      expect(out.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text)).toEqual([
        'Hel',
        'lo ',
        'wor',
        'ld',
      ]);
      const usage = out[out.length - 2] as Extract<StreamEvent, { type: 'usage' }>;
      expect(out[out.length - 1]).toEqual({ type: 'finish', reason: 'stop' });
      expect(usage.type).toBe('usage');
      expect(usage.usage).toEqual({
        inputTokens: 1000,
        cachedInputTokens: 200,
        cacheWriteTokens: 0,
        outputTokens: 500,
        reasoningTokens: h.reasoningTokens ? 100 : 0,
        totalTokens: 1500,
        reported: true,
      });
      expect(usage.cost.known).toBe(true);
      expect(usage.cost.source).toBe(h.cost.source);
      expect(usage.cost.usd).toBeCloseTo(h.cost.usd, 10);
      const view = run.views()[before];
      expect(view?.model).toBe(h.model);
      expect(view?.stream).toBe(true);
      expect(view?.lastUserText).toBe('Say hello');
      expect(view?.maxTokens).toBe(321);
      expect(run.credentialSent()).toBe(true);
    });

    it('completes: text, usage, cost, finish reason, model and provider', async () => {
      run.mock.queue(reply({ text: ['The answer ', 'is 42.'] }));
      const result = await run.provider.complete(request({ system: 'Be brief.' }));
      expect(result).toMatchObject({
        text: 'The answer is 42.',
        toolCalls: [],
        finishReason: 'stop',
        model: h.model,
        provider: h.providerId,
      });
      expect(result.cost.usd).toBeCloseTo(h.cost.usd, 10);
      expect(run.views().at(-1)?.system).toBe('Be brief.');
    });

    it('maps a length stop', async () => {
      run.mock.queue(reply({ text: ['cut o'], finish: 'length' }));
      expect((await run.provider.complete(request())).finishReason).toBe('length');
    });

    it('streams a tool call as deltas and normalizes it in complete()', async () => {
      const call = { id: 'call_1', name: 'get_weather', args: ['{"city":', '"Par', 'is"}'] };
      run.mock.queue(reply({ toolCalls: [call] }));
      const out = await events(run.provider.stream(request({ tools: [WEATHER], toolChoice: 'auto' })));
      const deltas = out.filter((e): e is Extract<StreamEvent, { type: 'tool_call' }> => e.type === 'tool_call');
      expect(deltas[0]).toMatchObject({ index: 0, id: 'call_1', name: 'get_weather' });
      expect(deltas.map((d) => d.argumentsDelta).join('')).toBe('{"city":"Paris"}');
      expect(out.at(-1)).toEqual({ type: 'finish', reason: 'tool_calls' });
      expect(run.views().at(-1)?.tools).toEqual(['get_weather']);

      run.mock.queue(reply({ toolCalls: [call] }));
      const done = await run.provider.complete(request({ tools: [WEATHER] }));
      expect(done.toolCalls).toEqual([{ id: 'call_1', name: 'get_weather', arguments: { city: 'Paris' } }]);
      expect(done.finishReason).toBe('tool_calls');
    });

    it('sends earlier tool calls and their results back', async () => {
      run.mock.queue(reply({ text: ['It is 18 C.'] }));
      await run.provider.complete({
        model: h.model,
        tools: [WEATHER],
        messages: [
          { role: 'user', content: 'Weather in Paris?' },
          { role: 'assistant', toolCalls: [{ id: 'call_1', name: 'get_weather', arguments: { city: 'Paris' } }] },
          { role: 'tool', toolCallId: 'call_1', content: '18 C, sunny' },
        ],
      });
      const view = run.views().at(-1);
      expect(view?.toolResults).toEqual([{ id: 'call_1', content: '18 C, sunny' }]);
      expect(view?.assistantToolCalls.map((c) => ({ ...c, arguments: JSON.parse(c.arguments) }))).toEqual([
        { id: 'call_1', name: 'get_weather', arguments: { city: 'Paris' } },
      ]);
    });

    describe('structured output', () => {
      const good = JSON.stringify({ city: 'Paris', temp: 18 });
      const bad = JSON.stringify({ city: 'Paris', temp: 'warm' });

      it('validates a first answer and sends the schema', async () => {
        const before = sent();
        run.mock.queue(reply({ text: [good] }));
        const out = await completeStructured<{ city: string; temp: number }>(run.provider, {
          ...request(),
          schema: SCHEMA,
        });
        expect(out).toMatchObject({ value: { city: 'Paris', temp: 18 }, attempts: 1 });
        const view = run.views()[before];
        expect(view?.schema).toEqual(SCHEMA.schema);
        expect(view?.schemaName).toBeTruthy();
      });

      it('accepts JSON in a code fence', async () => {
        run.mock.queue(reply({ text: ['```json\n', good, '\n```'] }));
        expect((await completeStructured(run.provider, { ...request(), schema: SCHEMA })).value).toEqual({
          city: 'Paris',
          temp: 18,
        });
      });

      it('repairs once: the second request names the problem, and usage and cost add up', async () => {
        const before = sent();
        run.mock.queue(reply({ text: [bad] }), reply({ text: [good] }));
        const out = await completeStructured(run.provider, { ...request(), schema: SCHEMA });
        expect(out.attempts).toBe(2);
        expect(sent() - before).toBe(2);
        const repair = run.views()[before + 1];
        expect(repair?.lastUserText).toContain('did not match');
        expect(repair?.lastUserText).toContain('$.temp');
        expect(out.usage.inputTokens).toBe(2000);
        expect(out.cost.usd).toBeCloseTo(h.cost.usd * 2, 10);
      });

      it('throws OMNI_LLM_SCHEMA_INVALID after exactly one repair attempt', async () => {
        const before = sent();
        run.mock.queue(reply({ text: ['not json at all'] }), reply({ text: [bad] }));
        const error = await rejection(completeStructured(run.provider, { ...request(), schema: SCHEMA }));
        expect(error.code).toBe('OMNI_LLM_SCHEMA_INVALID');
        expect(sent() - before).toBe(2);
        expect(error.details?.issues).toEqual(expect.arrayContaining([expect.anything()]));
      });
    });

    it('sends the effort the model accepts, and refuses one it does not before sending', async () => {
      run.mock.queue(reply({ text: ['ok'] }));
      await run.provider.complete(request({ effort: h.effort }));
      expect(run.views().at(-1)?.effort).toBe(h.effort);
      const before = sent();
      const error = await rejection(run.provider.complete(request({ effort: h.badEffort })));
      expect(error).toMatchObject({ code: 'OMNI_LLM_UNSUPPORTED', details: { capability: 'effort' } });
      expect(sent()).toBe(before);
    });

    describe.each([
      [
        'image',
        h.image,
        { type: 'image' as const, url: 'https://example.test/cat.png' },
        { type: 'image' as const, data: PNG, mime: 'image/png' },
        'images',
      ],
      [
        'audio',
        h.audio,
        { type: 'audio' as const, data: WAV, mime: 'audio/wav' },
        { type: 'audio' as const, data: 'UklGRg==', mime: 'audio/mpeg' },
        'audios',
      ],
      [
        'video',
        h.video,
        { type: 'video' as const, url: 'https://example.test/clip.mp4' },
        { type: 'video' as const, data: new Uint8Array([0, 0, 0, 24]), mime: 'video/mp4' },
        'videos',
      ],
    ] as const)('%s input', (kind, supported, one, two, count) => {
      it(supported ? 'forwards every part' : 'is refused before anything is sent', async () => {
        const before = sent();
        const content = [{ type: 'text' as const, text: 'Describe these.' }, one, two];
        if (supported) {
          run.mock.queue(reply({ text: ['ok'] }));
          await run.provider.complete({ model: h.model, messages: [{ role: 'user', content }] });
          const view = run.views()[before];
          // Audio from a URL is refused on the wire formats that need inline audio, so only inline audio is in this list.
          expect(view?.[count]).toBe(2);
          expect(view?.lastUserText).toBe('Describe these.');
        } else {
          const error = await rejection(
            run.provider.complete({ model: h.model, messages: [{ role: 'user', content }] }),
          );
          expect(error).toMatchObject({
            code: 'OMNI_LLM_UNSUPPORTED',
            details: { capability: kind === 'image' ? 'image' : kind },
          });
          expect(sent()).toBe(before);
        }
      });
    });

    it.skipIf(isFake)('refuses audio given only as a URL where the endpoint takes inline audio', async () => {
      if (!h.audio) return;
      const before = sent();
      const error = await rejection(
        run.provider.complete({
          model: h.model,
          messages: [{ role: 'user', content: [{ type: 'audio', url: 'https://example.test/a.wav' }] }],
        }),
      );
      expect(error.code).toBe('OMNI_LLM_UNSUPPORTED');
      expect(sent()).toBe(before);
    });

    it(h.stopAndSeed ? 'forwards stop and seed' : 'refuses stop and seed instead of dropping them', async () => {
      const before = sent();
      if (h.stopAndSeed) {
        run.mock.queue(reply({ text: ['ok'] }));
        await run.provider.complete(request({ stop: ['END'], seed: 7 }));
      } else {
        const error = await rejection(run.provider.complete(request({ stop: ['END'], seed: 7 })));
        expect(error.code).toBe('OMNI_LLM_UNSUPPORTED');
        expect(sent()).toBe(before);
      }
    });

    it('refuses a malformed request before sending', async () => {
      const before = sent();
      for (const bad of [
        { model: h.model },
        { model: h.model, messages: [], input: 'x' },
        {
          model: h.model,
          messages: [
            { role: 'user', content: 'x' },
            { role: 'tool', toolCallId: 'nope', content: 'x' },
          ],
        },
        { model: '', input: 'x' },
        { model: h.model, input: 'x', tools: [{ name: 'a b' }] },
      ] as LlmRequest[]) {
        const error = await rejection(run.provider.complete(bad));
        expect(error.code).toBe('OMNI_LLM_BAD_REQUEST');
        expect(error.details?.issues).toEqual(expect.arrayContaining([expect.any(String)]));
      }
      expect(sent()).toBe(before);
    });

    it.skipIf(isFake)('maps provider failures to OMNI_LLM errors that carry no credential', async () => {
      for (const [status, code] of [
        [401, 'OMNI_LLM_AUTH'],
        [429, 'OMNI_LLM_RATE_LIMITED'],
        [500, 'OMNI_LLM_PROVIDER'],
      ] as const) {
        run.mock.queue({ status, retryAfter: 7 });
        const error = await rejection(run.provider.complete(request()));
        expect(error.code).toBe(code);
        expect(error.details?.status).toBe(status);
        if (h.http && status === 429) expect(error.details?.retryAfterSeconds).toBe(7);
        if (h.http && status === 500) expect(error.details?.retryable).toBe(true);
        if (holdsSecret) {
          expect(errorText(error)).not.toContain(run.secret);
          expect(String(error.details?.providerMessage)).toContain('[redacted]');
        }
      }
    });

    it.skipIf(isFake)('fails with OMNI_LLM_STREAM when the stream ends without a terminal event', async () => {
      run.mock.queue(reply({ text: ['par'], cut: true }));
      const seen: string[] = [];
      const error = await rejection(
        (async () => {
          for await (const e of run.provider.stream(request())) if (e.type === 'text') seen.push(e.text);
        })(),
      );
      expect(error.code).toBe('OMNI_LLM_STREAM');
      expect(seen.join('')).toBe('par');
    });

    it('turns an error inside the stream into OMNI_LLM_PROVIDER without the credential', async () => {
      run.mock.queue({ text: ['partial'], errorEvent: `upstream failed for ${run.secret}` });
      const error = await rejection(run.provider.complete(request()));
      expect(error.code).toBe('OMNI_LLM_PROVIDER');
      if (holdsSecret) expect(errorText(error)).not.toContain(run.secret);
    });

    it('cancels through the abort signal and closes the upstream request', async () => {
      const before = run.mock.closed();
      const controller = new AbortController();
      run.mock.queue(reply({ text: ['one', 'two'], hang: true }));
      const error = await rejection(
        (async () => {
          for await (const e of run.provider.stream(request({ signal: controller.signal })))
            if (e.type === 'text') controller.abort();
        })(),
      );
      expect(error.code).toBe('OMNI_LLM_ABORTED');
      if (!isFake) await until(() => run.mock.closed() > before);
      if (!isFake) expect(run.mock.closed()).toBeGreaterThan(before);
    });

    it('refuses to start when the signal is already aborted', async () => {
      const before = sent();
      const error = await rejection(run.provider.complete(request({ signal: AbortSignal.abort() })));
      expect(error.code).toBe('OMNI_LLM_ABORTED');
      expect(sent()).toBe(before);
    });

    it('closes the upstream request when the consumer stops reading', async () => {
      const before = run.mock.closed();
      run.mock.queue(reply({ text: ['one', 'two'], hang: true }));
      const it = run.provider.stream(request());
      await it.next();
      await it.return(undefined);
      if (!isFake) await until(() => run.mock.closed() > before);
      if (!isFake) expect(run.mock.closed()).toBeGreaterThan(before);
    });

    it.skipIf(!holdsSecret)('keeps the credential out of the provider object', () => {
      expect(JSON.stringify(run.provider)).not.toContain(run.secret);
      expect(inspect(run.provider, { depth: 10, showHidden: true })).not.toContain(run.secret);
    });
  });
}
