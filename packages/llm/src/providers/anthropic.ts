/**
 * Anthropic Messages (https://api.anthropic.com/v1/messages): `x-api-key`,
 * `anthropic-version`, effort in `output_config.effort` (low to max), images
 * as base64 or URL blocks. Audio and video input are refused: Claude takes
 * images only.
 */
import { type CapabilityOverride, resolveCapabilities } from '../capabilities.ts';
import { llmError } from '../errors.ts';
import type { FetchLike } from '../http.ts';
import type { PriceRow } from '../pricing.ts';
import { defineProvider } from '../provider.ts';
import type { LlmProvider } from '../types.ts';
import { buildAnthropicBody, DEFAULT_MAX_TOKENS } from '../wire/anthropic.ts';
import { CONSERVATIVE, joinUrl, runHttp } from './run.ts';

export type AnthropicOptions = {
  apiKey: string;
  /** Default `https://api.anthropic.com`. `/v1/messages` is added. */
  baseUrl?: string | undefined;
  /** The `anthropic-version` header. Default `2023-06-01`. */
  version?: string | undefined;
  /** `max_tokens` when a request gives no `maxOutputTokens` (Messages requires one). Default 8192. */
  defaultMaxTokens?: number | undefined;
  capabilities?: CapabilityOverride;
  prices?: readonly PriceRow[] | undefined;
  fetch?: FetchLike | undefined;
};

export function anthropic(options: AnthropicOptions): LlmProvider {
  if (typeof options.apiKey !== 'string' || options.apiKey === '') {
    throw llmError(
      'OMNI_LLM_NO_CREDENTIALS',
      'anthropic needs an apiKey (read it from ANTHROPIC_API_KEY on the server).',
      {
        details: { missing: ['apiKey'] },
      },
    );
  }
  const base = options.baseUrl ?? 'https://api.anthropic.com';
  const headers = { 'x-api-key': options.apiKey, 'anthropic-version': options.version ?? '2023-06-01' };
  return defineProvider({
    id: 'anthropic',
    family: 'anthropic',
    capabilities: (model) => resolveCapabilities(model, CONSERVATIVE, options.capabilities),
    secrets: [options.apiKey],
    prices: options.prices,
    run: (request, { signal, redact }) =>
      runHttp(
        'messages',
        { provider: 'anthropic', fetch: options.fetch, redact },
        {
          url: joinUrl(base, 'v1/messages'),
          headers,
          body: buildAnthropicBody(request, 'anthropic', options.defaultMaxTokens ?? DEFAULT_MAX_TOKENS),
        },
        signal,
      ),
  });
}
