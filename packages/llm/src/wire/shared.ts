/**
 * Helpers the wire formats share: the events a decoder produces before the
 * provider wrapper merges them, usage parsing and tool-call argument text.
 */
import { llmError } from '../errors.ts';
import type { PreparedRequest } from '../request.ts';
import type { FinishReason, Usage } from '../types.ts';

/** What a wire decoder yields. The provider wrapper turns it into StreamEvents. */
export type RawEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; index: number; id?: string | undefined; name?: string | undefined; argumentsDelta: string }
  | { type: 'usage'; usage: Partial<Omit<Usage, 'reported'>>; providerUsd?: number | undefined }
  | { type: 'finish'; reason: FinishReason };

export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;

/** Set `key` on `target` only when `value` is defined (exactOptionalPropertyTypes friendly). */
export function put<T extends object>(target: T, key: string, value: unknown): void {
  if (value !== undefined) (target as Record<string, unknown>)[key] = value;
}

/** Usage fields from an OpenAI-style `usage` object, in either the chat or the responses spelling. */
export function parseUsage(
  raw: unknown,
): { usage: Partial<Omit<Usage, 'reported'>>; providerUsd: number | undefined } | undefined {
  if (!isObject(raw)) return undefined;
  const input = num(raw.prompt_tokens) ?? num(raw.input_tokens);
  const output = num(raw.completion_tokens) ?? num(raw.output_tokens);
  const inDetails = isObject(raw.prompt_tokens_details)
    ? raw.prompt_tokens_details
    : isObject(raw.input_tokens_details)
      ? raw.input_tokens_details
      : {};
  const outDetails = isObject(raw.completion_tokens_details)
    ? raw.completion_tokens_details
    : isObject(raw.output_tokens_details)
      ? raw.output_tokens_details
      : {};
  const usage: Partial<Omit<Usage, 'reported'>> = {};
  put(usage, 'inputTokens', input);
  put(usage, 'outputTokens', output);
  put(usage, 'totalTokens', num(raw.total_tokens));
  put(usage, 'cachedInputTokens', num(inDetails.cached_tokens));
  put(usage, 'cacheWriteTokens', num(inDetails.cache_write_tokens));
  put(usage, 'reasoningTokens', num(outDetails.reasoning_tokens));
  return { usage, providerUsd: num(raw.cost) };
}

/** Arguments as JSON text: strings pass through, objects are serialized (some providers send them parsed). */
export function argumentsText(args: unknown): string {
  if (typeof args === 'string') return args;
  if (args === undefined || args === null) return '';
  return JSON.stringify(args);
}

/** The provider's own error message from a JSON error body or event, trimmed. */
export function providerMessage(body: unknown): string | undefined {
  if (typeof body === 'string') return body.slice(0, 500);
  if (!isObject(body)) return undefined;
  const nested = isObject(body.error) ? body.error : body;
  const message = nested.message ?? (typeof body.error === 'string' ? body.error : undefined) ?? body.detail;
  if (typeof message === 'string') return message.slice(0, 500);
  if (Array.isArray(body.errors) && isObject(body.errors[0]) && typeof body.errors[0].message === 'string') {
    return body.errors[0].message.slice(0, 500);
  }
  return undefined;
}

/** OMNI_LLM_PROVIDER for an error event inside a stream. */
export function streamProviderError(provider: string, body: unknown, redact: (text: string) => string): Error {
  const message = redact(providerMessage(body) ?? 'the provider sent an error event');
  const code = isObject(body) && isObject(body.error) ? (body.error.code ?? body.error.type) : undefined;
  return llmError('OMNI_LLM_PROVIDER', `${provider} sent an error in the stream: ${message}`, {
    details: {
      provider,
      providerMessage: message,
      ...(typeof code === 'string' || typeof code === 'number' ? { providerCode: code } : {}),
    },
  });
}

/** OMNI_LLM_STREAM for data that is not what the wire format promises. */
export function streamError(provider: string, what: string, redact: (text: string) => string): Error {
  return llmError('OMNI_LLM_STREAM', `${provider} stream: ${redact(what)}`, { details: { provider } });
}

/** The JSON schema a tool takes, with the default empty object. */
export function toolParameters(parameters: Readonly<Record<string, unknown>> | undefined): Record<string, unknown> {
  return parameters === undefined ? { type: 'object', properties: {} } : { ...parameters };
}

/** Throw OMNI_LLM_UNSUPPORTED for a request field the wire format has no place for, instead of dropping it. */
export function noParam(provider: string, p: PreparedRequest, name: 'stop' | 'seed'): void {
  if (p[name] === undefined) return;
  throw llmError(
    'OMNI_LLM_UNSUPPORTED',
    `${provider} model "${p.model}" has no \`${name}\` setting on this endpoint. Nothing was sent.`,
    {
      details: { provider, model: p.model, capability: name },
    },
  );
}
