/**
 * OpenRouter (https://openrouter.ai/api/v1). Chat Completions by default,
 * Responses on request. Effort goes in `reasoning: { effort }`, usage always
 * carries `cost`, and image, audio and video parts use `image_url`,
 * `input_audio` and `video_url` (chat) or `input_*` blocks (Responses).
 */
import { type CapabilityOverride, resolveCapabilities } from '../capabilities.ts';
import { llmError } from '../errors.ts';
import type { FetchLike } from '../http.ts';
import type { PriceRow } from '../pricing.ts';
import { defineProvider } from '../provider.ts';
import type { LlmProvider } from '../types.ts';
import { buildChatBody } from '../wire/chat.ts';
import { buildResponsesBody } from '../wire/responses.ts';
import { CONSERVATIVE, joinUrl, runHttp } from './run.ts';

export type OpenRouterOptions = {
  apiKey: string;
  /** Default `https://openrouter.ai/api/v1`. */
  baseUrl?: string | undefined;
  /** Sent as `HTTP-Referer`, for OpenRouter's rankings. */
  referer?: string | undefined;
  /** Sent as `X-Title`. */
  title?: string | undefined;
  format?: 'chat' | 'responses' | undefined;
  capabilities?: CapabilityOverride;
  prices?: readonly PriceRow[] | undefined;
  fetch?: FetchLike | undefined;
};

export function openrouter(options: OpenRouterOptions): LlmProvider {
  if (typeof options.apiKey !== 'string' || options.apiKey === '') {
    throw llmError(
      'OMNI_LLM_NO_CREDENTIALS',
      'openrouter needs an apiKey (read it from OPENROUTER_API_KEY on the server).',
      {
        details: { missing: ['apiKey'] },
      },
    );
  }
  const base = options.baseUrl ?? 'https://openrouter.ai/api/v1';
  const format = options.format ?? 'chat';
  const headers: Record<string, string> = { authorization: `Bearer ${options.apiKey}` };
  if (options.referer !== undefined) headers['http-referer'] = options.referer;
  if (options.title !== undefined) headers['x-title'] = options.title;
  return defineProvider({
    id: 'openrouter',
    family: 'openrouter',
    capabilities: (model) => resolveCapabilities(model, CONSERVATIVE, options.capabilities),
    secrets: [options.apiKey],
    prices: options.prices,
    run: (request, { signal, redact }) =>
      runHttp(
        format,
        { provider: 'openrouter', fetch: options.fetch, redact },
        format === 'chat'
          ? {
              url: joinUrl(base, 'chat/completions'),
              headers,
              body: buildChatBody(request, {
                provider: 'openrouter',
                includeUsage: false,
                effort: 'reasoning',
                maxTokens: 'max_tokens',
              }),
            }
          : {
              url: joinUrl(base, 'responses'),
              headers,
              body: buildResponsesBody(request, { provider: 'openrouter', commentary: false }),
            },
        signal,
      ),
  });
}
