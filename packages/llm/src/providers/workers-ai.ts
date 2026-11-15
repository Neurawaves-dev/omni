/**
 * Cloudflare Workers AI through the Worker binding: `env.AI.run(model, inputs,
 * { gateway: { id } })` (developers.cloudflare.com/ai-gateway/usage/worker-binding-methods).
 * Inputs take the Chat Completions shape (`messages`) or the Responses shape
 * (`input`, `max_output_tokens`); with `stream: true` the binding returns a
 * ReadableStream of server-sent events, decoded like the REST routes. A
 * binding that answers with an object instead of a stream is decoded as a
 * complete body. No network code lives here, so it runs inside Workers only
 * as far as the binding does; tests pass a fake binding.
 */
import { type CapabilityOverride, resolveCapabilities } from '../capabilities.ts';
import { llmError } from '../errors.ts';
import { abortedError, isAbort } from '../http.ts';
import type { PriceRow } from '../pricing.ts';
import { defineProvider } from '../provider.ts';
import { messageOf } from '../redact.ts';
import { sseEvents } from '../sse.ts';
import type { LlmProvider } from '../types.ts';
import { buildChatBody, decodeChat, decodeChatBody } from '../wire/chat.ts';
import { buildResponsesBody, decodeResponses, decodeResponsesBody } from '../wire/responses.ts';
import { isObject, type RawEvent } from '../wire/shared.ts';
import { CONSERVATIVE, defaultFormat, isByteStream } from './run.ts';

/** The part of Cloudflare's `Ai` binding this provider uses. */
export type AiBinding = {
  run(model: string, inputs: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
};

export type GatewayOptions = {
  skipCache?: boolean;
  cacheTtl?: number;
  cacheKey?: string;
  collectLog?: boolean;
  metadata?: Record<string, string | number | boolean>;
};

export type WorkersAiOptions = {
  /** `env.AI`. */
  binding: AiBinding;
  /** The AI Gateway to route through. Needed for third-party models and prepaid credits. */
  gatewayId?: string | undefined;
  /** More gateway options: cache, logging, metadata. */
  gateway?: GatewayOptions | undefined;
  /** Default: `responses` for Muse models, else `chat`. */
  format?: 'chat' | 'responses' | undefined;
  capabilities?: CapabilityOverride;
  prices?: readonly PriceRow[] | undefined;
};

function bindingError(error: unknown, redact: (text: string) => string) {
  const status = (error as { status?: unknown } | null)?.status;
  const said = redact(messageOf(error)).slice(0, 500);
  const details = { provider: 'workers-ai', providerMessage: said, ...(typeof status === 'number' ? { status } : {}) };
  if (status === 401 || status === 403)
    return llmError('OMNI_LLM_AUTH', `workers-ai rejected the request (HTTP ${status}): ${said}`, { details });
  if (status === 429)
    return llmError('OMNI_LLM_RATE_LIMITED', `workers-ai rate limit (HTTP 429): ${said}`, { details });
  return llmError('OMNI_LLM_PROVIDER', `workers-ai failed: ${said}`, { details });
}

export function workersAi(options: WorkersAiOptions): LlmProvider {
  if (typeof options.binding?.run !== 'function') {
    throw llmError('OMNI_LLM_NO_CREDENTIALS', 'workersAi needs the AI binding (`env.AI`) from the Worker.', {
      details: { missing: ['binding'] },
    });
  }
  const binding = options.binding;
  const gateway =
    options.gatewayId === undefined && options.gateway === undefined
      ? undefined
      : { ...options.gateway, id: options.gatewayId ?? 'default' };
  return defineProvider({
    id: 'workers-ai',
    family: 'cloudflare',
    capabilities: (model) => resolveCapabilities(model, CONSERVATIVE, options.capabilities),
    secrets: [],
    prices: options.prices,
    async *run(request, { signal, redact }) {
      const format = options.format ?? defaultFormat(request.model);
      const wire =
        format === 'chat'
          ? buildChatBody(request, {
              provider: 'workers-ai',
              includeUsage: true,
              effort: 'reasoning_effort',
              maxTokens: 'max_tokens',
            })
          : buildResponsesBody(request, { provider: 'workers-ai', commentary: false });
      const { model, ...inputs } = wire;
      const runOptions: Record<string, unknown> = { signal };
      if (gateway !== undefined) runOptions.gateway = gateway;
      let result: unknown;
      try {
        result = await binding.run(String(model), inputs, runOptions);
      } catch (error) {
        if (signal.aborted || isAbort(error)) throw abortedError('workers-ai');
        throw bindingError(error, redact);
      }
      let events: AsyncGenerator<RawEvent, void, undefined> | RawEvent[];
      if (result instanceof Response) {
        if (!result.ok)
          throw bindingError(Object.assign(new Error(await result.text()), { status: result.status }), redact);
        if (result.body === null)
          throw llmError('OMNI_LLM_STREAM', 'workers-ai answered without a body.', {
            details: { provider: 'workers-ai' },
          });
        result = result.body;
      }
      if (isByteStream(result)) {
        const sse = sseEvents(result);
        events = format === 'chat' ? decodeChat(sse, 'workers-ai', redact) : decodeResponses(sse, 'workers-ai', redact);
      } else if (isObject(result)) {
        events =
          format === 'chat'
            ? decodeChatBody(result, 'workers-ai', redact)
            : decodeResponsesBody(result, 'workers-ai', redact);
      } else {
        throw llmError(
          'OMNI_LLM_STREAM',
          'workers-ai answered with something that is neither a stream nor a JSON body.',
          {
            details: { provider: 'workers-ai' },
          },
        );
      }
      yield* events;
    },
  });
}
