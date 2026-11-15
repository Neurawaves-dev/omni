/**
 * The Meta Model API (https://api.meta.ai/v1): Muse Ember, Spark and Wonder
 * over the Responses API (dev.meta.ai/docs/protocols/responses). Bearer key
 * (`MODEL_API_KEY` in Meta's docs), effort in `reasoning.effort`, input as
 * `input_text`, `input_image`, `input_audio` and `input_video` blocks. Requests
 * are stateless (`store: false`); the model id is Meta's own, `muse-ember-1.0`.
 */
import { type CapabilityOverride, resolveCapabilities } from '../capabilities.ts';
import { llmError } from '../errors.ts';
import type { FetchLike } from '../http.ts';
import type { PriceRow } from '../pricing.ts';
import { defineProvider } from '../provider.ts';
import type { LlmProvider } from '../types.ts';
import { buildResponsesBody } from '../wire/responses.ts';
import { CONSERVATIVE, joinUrl, runHttp } from './run.ts';

export type MetaOptions = {
  apiKey: string;
  /** Default `https://api.meta.ai/v1`. */
  baseUrl?: string | undefined;
  capabilities?: CapabilityOverride;
  prices?: readonly PriceRow[] | undefined;
  fetch?: FetchLike | undefined;
};

export function meta(options: MetaOptions): LlmProvider {
  if (typeof options.apiKey !== 'string' || options.apiKey === '') {
    throw llmError(
      'OMNI_LLM_NO_CREDENTIALS',
      'meta needs an apiKey (Meta calls it MODEL_API_KEY; read it on the server).',
      {
        details: { missing: ['apiKey'] },
      },
    );
  }
  const base = options.baseUrl ?? 'https://api.meta.ai/v1';
  const headers = { authorization: `Bearer ${options.apiKey}` };
  return defineProvider({
    id: 'meta',
    family: 'meta',
    capabilities: (model) => resolveCapabilities(model, CONSERVATIVE, options.capabilities),
    secrets: [options.apiKey],
    prices: options.prices,
    run: (request, { signal, redact }) =>
      runHttp(
        'responses',
        { provider: 'meta', fetch: options.fetch, redact },
        {
          url: joinUrl(base, 'responses'),
          headers,
          body: buildResponsesBody(request, { provider: 'meta', commentary: true, store: false }),
        },
        signal,
      ),
  });
}
