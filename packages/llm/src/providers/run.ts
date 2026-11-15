/**
 * Shared plumbing for providers that speak one of the three wire formats
 * over HTTP: send the body, then decode the event stream (or a plain JSON
 * body when a server ignores `stream`).
 */
import { llmError } from '../errors.ts';
import { type HttpContext, postJson } from '../http.ts';
import type { Redactor } from '../redact.ts';
import { sseEvents } from '../sse.ts';
import type { Capabilities } from '../types.ts';
import { decodeAnthropic } from '../wire/anthropic.ts';
import { decodeChat, decodeChatBody } from '../wire/chat.ts';
import { decodeResponses, decodeResponsesBody } from '../wire/responses.ts';
import { isObject, type RawEvent } from '../wire/shared.ts';

export type WireFormat = 'chat' | 'responses' | 'messages';

/** Chat and Responses where a model offers both: Meta's Muse models speak Responses, everything else Chat Completions. */
export function defaultFormat(model: string): 'chat' | 'responses' {
  return /(^|\/)muse-/.test(model.toLowerCase()) ? 'responses' : 'chat';
}

export type WireRequest = {
  url: string;
  headers: Readonly<Record<string, string>>;
  body: unknown;
};

/** POST a request and decode the answer in the given wire format. */
export async function* runHttp(
  format: WireFormat,
  ctx: HttpContext,
  request: WireRequest,
  signal: AbortSignal,
): AsyncGenerator<RawEvent, void, undefined> {
  const res = await postJson(ctx, request.url, request.headers, request.body, signal);
  const body = res.body as ReadableStream<Uint8Array>;
  const type = res.headers.get('content-type') ?? '';
  if (type.includes('application/json') && format !== 'messages') {
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw llmError('OMNI_LLM_STREAM', `${ctx.provider} answered with JSON that does not parse.`, {
        details: { provider: ctx.provider },
      });
    }
    yield* format === 'chat'
      ? decodeChatBody(json, ctx.provider, ctx.redact)
      : decodeResponsesBody(json, ctx.provider, ctx.redact);
    return;
  }
  const events = sseEvents(body);
  if (format === 'chat') yield* decodeChat(events, ctx.provider, ctx.redact);
  else if (format === 'responses') yield* decodeResponses(events, ctx.provider, ctx.redact);
  else yield* decodeAnthropic(events, ctx.provider, ctx.redact);
}

/** A stream the Workers AI binding may return: a ReadableStream of SSE bytes. */
export function isByteStream(value: unknown): value is ReadableStream<Uint8Array> {
  return isObject(value) && typeof (value as { getReader?: unknown }).getReader === 'function';
}

/** Join a base URL and a path without doubling slashes. */
export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/** The capabilities of a provider for models the table does not know. */
export const CONSERVATIVE: Capabilities = Object.freeze({
  vision: false,
  audio: false,
  video: false,
  tools: true,
  jsonSchema: true,
  efforts: Object.freeze([]),
});

export type { Redactor };
