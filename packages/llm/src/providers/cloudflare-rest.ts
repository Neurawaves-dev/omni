/**
 * Cloudflare over REST: the OpenAI-compatible routes of the AI Gateway REST
 * API, `POST /accounts/{account}/ai/v1/chat/completions` and `/ai/v1/responses`
 * (developers.cloudflare.com/ai-gateway/usage/rest-api). The account id and
 * an API token with Account > Workers AI > Read come from the caller's
 * environment; this module never reads the process environment. A gateway id is sent as
 * `cf-aig-gateway-id`. Models are `author/model` (third party, for example
 * `meta/muse-ember-1.0`) or `@cf/author/model`.
 */
import { type CapabilityOverride, resolveCapabilities } from '../capabilities.ts';
import { llmError } from '../errors.ts';
import type { FetchLike } from '../http.ts';
import type { PriceRow } from '../pricing.ts';
import { defineProvider } from '../provider.ts';
import type { LlmProvider } from '../types.ts';
import { buildChatBody } from '../wire/chat.ts';
import { buildResponsesBody } from '../wire/responses.ts';
import { CONSERVATIVE, defaultFormat, joinUrl, runHttp } from './run.ts';

export type CloudflareRestOptions = {
  /** For example `env.CLOUDFLARE_ACCOUNT_ID`. */
  accountId: string;
  /** For example `env.CLOUDFLARE_API_TOKEN`. */
  apiToken: string;
  /** An AI Gateway name; `default` creates one on first use. */
  gatewayId?: string | undefined;
  /** Default `https://api.cloudflare.com/client/v4`. */
  baseUrl?: string | undefined;
  /** Default: `responses` for Muse models, else `chat`. */
  format?: 'chat' | 'responses' | undefined;
  capabilities?: CapabilityOverride;
  prices?: readonly PriceRow[] | undefined;
  fetch?: FetchLike | undefined;
};

export function cloudflareRest(options: CloudflareRestOptions): LlmProvider {
  const missing = [
    ...(typeof options.accountId === 'string' && options.accountId !== '' ? [] : ['accountId']),
    ...(typeof options.apiToken === 'string' && options.apiToken !== '' ? [] : ['apiToken']),
  ];
  if (missing.length > 0) {
    throw llmError(
      'OMNI_LLM_NO_CREDENTIALS',
      `cloudflareRest needs ${missing.join(' and ')} (pass them from the server environment).`,
      {
        details: { missing },
      },
    );
  }
  const base = joinUrl(
    options.baseUrl ?? 'https://api.cloudflare.com/client/v4',
    `accounts/${encodeURIComponent(options.accountId)}/ai/v1`,
  );
  const headers: Record<string, string> = { authorization: `Bearer ${options.apiToken}` };
  if (options.gatewayId !== undefined) headers['cf-aig-gateway-id'] = options.gatewayId;
  return defineProvider({
    id: 'cloudflare-rest',
    family: 'cloudflare',
    capabilities: (model) => resolveCapabilities(model, CONSERVATIVE, options.capabilities),
    secrets: [options.apiToken],
    prices: options.prices,
    run: (request, { signal, redact }) => {
      const format = options.format ?? defaultFormat(request.model);
      return runHttp(
        format,
        { provider: 'cloudflare-rest', fetch: options.fetch, redact },
        format === 'chat'
          ? {
              url: joinUrl(base, 'chat/completions'),
              headers,
              body: buildChatBody(request, {
                provider: 'cloudflare-rest',
                includeUsage: true,
                effort: 'reasoning_effort',
                maxTokens: 'max_tokens',
              }),
            }
          : {
              url: joinUrl(base, 'responses'),
              headers,
              body: buildResponsesBody(request, { provider: 'cloudflare-rest', commentary: false }),
            },
        signal,
      );
    },
  });
}
