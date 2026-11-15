/**
 * Any OpenAI-compatible endpoint: hosted gateways and local servers (llama.cpp,
 * vLLM, Ollama, LM Studio). Chat Completions by default, Responses on request.
 * A local server often needs no key; a model the table does not know is text
 * only until you say otherwise with `capabilities`.
 */
import { type CapabilityOverride, resolveCapabilities } from '../capabilities.ts';
import { llmError } from '../errors.ts';
import type { FetchLike } from '../http.ts';
import type { PriceRow } from '../pricing.ts';
import { defineProvider } from '../provider.ts';
import type { LlmProvider } from '../types.ts';
import { buildChatBody, type ChatWireOptions } from '../wire/chat.ts';
import { buildResponsesBody } from '../wire/responses.ts';
import { CONSERVATIVE, joinUrl, runHttp } from './run.ts';

export type OpenAiCompatibleOptions = {
  /** For example `http://127.0.0.1:11434/v1`. `/chat/completions` is added. */
  baseUrl: string;
  /** Sent as `Authorization: Bearer`. Local servers usually need none. */
  apiKey?: string | undefined;
  /** Provider id in results and errors. Default `openai-compatible`. */
  id?: string | undefined;
  /** Extra headers, for example `{ 'x-team': 'a' }`. */
  headers?: Readonly<Record<string, string>> | undefined;
  /** Default `chat`. */
  format?: 'chat' | 'responses' | undefined;
  /** Flags for models the table does not know (or overrides for ones it does). */
  capabilities?: CapabilityOverride;
  /** Rows (with `provider` equal to `id`) or `'free'` for local servers. Without them cost is unknown. */
  prices?: readonly PriceRow[] | 'free' | undefined;
  fetch?: FetchLike | undefined;
  /** Ask for a usage chunk with `stream_options`. Default true. */
  includeUsage?: boolean | undefined;
  /** How the effort is sent. Default `reasoning_effort`. */
  effort?: ChatWireOptions['effort'] | undefined;
  /** Default `max_tokens`. */
  maxTokens?: ChatWireOptions['maxTokens'] | undefined;
};

export function openaiCompatible(options: OpenAiCompatibleOptions): LlmProvider {
  if (typeof options.baseUrl !== 'string' || options.baseUrl.trim() === '') {
    throw llmError(
      'OMNI_LLM_NO_CREDENTIALS',
      'openaiCompatible needs a baseUrl, for example "http://127.0.0.1:11434/v1".',
      {
        details: { missing: ['baseUrl'] },
      },
    );
  }
  const id = options.id ?? 'openai-compatible';
  const format = options.format ?? 'chat';
  const wire: Omit<ChatWireOptions, 'provider'> = {
    includeUsage: options.includeUsage ?? true,
    effort: options.effort ?? 'reasoning_effort',
    maxTokens: options.maxTokens ?? 'max_tokens',
  };
  const headers: Record<string, string> = { ...options.headers };
  if (options.apiKey !== undefined && options.apiKey !== '') headers.authorization = `Bearer ${options.apiKey}`;
  const secrets = [
    options.apiKey,
    ...Object.entries(headers)
      .filter(([k]) => /key|token|auth|secret/i.test(k))
      .map(([, v]) => v),
  ];
  return defineProvider({
    id,
    family: id,
    capabilities: (model) => resolveCapabilities(model, CONSERVATIVE, options.capabilities),
    secrets,
    prices: options.prices,
    run: (request, { signal, redact }) =>
      runHttp(
        format,
        { provider: id, fetch: options.fetch, redact },
        format === 'chat'
          ? {
              url: joinUrl(options.baseUrl, 'chat/completions'),
              headers,
              body: buildChatBody(request, { provider: id, ...wire }),
            }
          : {
              url: joinUrl(options.baseUrl, 'responses'),
              headers,
              body: buildResponsesBody(request, { provider: id, commentary: false }),
            },
        signal,
      ),
  });
}
