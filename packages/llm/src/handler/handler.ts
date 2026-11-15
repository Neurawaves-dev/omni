/**
 * createChatCompletionsHandler: a fetch handler that serves an
 * OpenAI-compatible `POST /chat/completions` (SSE chunks with `tool_calls`
 * deltas, a usage chunk on request, `[DONE]`) from any LlmProvider. Two hooks
 * let the host shape the call:
 *
 * - `beforeCall` sees the parsed request and may return a changed one, for
 *   example with scene context added to the system prompt.
 * - `filterText` returns a per-request TextFilter that every streamed text
 *   delta passes through, for example one that cuts cue tokens out. A filter
 *   holds state between chunks, so it can remove a token split across them.
 *
 * Authentication, rate limits and routing belong to the Worker route around
 * this handler. Unknown body fields (including `extra_body`) are ignored.
 */
import { isOmniError, type OmniError } from '@omni/core';
import { llmError } from '../errors.ts';
import { messageOf } from '../redact.ts';
import type { FinishReason, LlmProvider, LlmRequest, StreamEvent, Usage } from '../types.ts';
import { extraOf, parseChatBody } from './parse.ts';

/** Filters streamed text. `push` takes a delta and returns what may be sent now; `flush` returns what it still held at the end. */
export type TextFilter = {
  push(text: string): string;
  flush(): string;
};

export type HandlerContext = {
  /** The HTTP request, for headers such as a session id. Its body has been read. */
  http: Request;
  /** The parsed JSON body as sent. */
  body: Record<string, unknown>;
  /** `body.extra_body` when present, else the fields that are not Chat Completions fields. */
  extra: Record<string, unknown> | undefined;
  /** The model request built from the body (with the handler's `model` option applied). */
  request: LlmRequest;
};

export type ChatCompletionsHooks = {
  /** Return a changed request, or nothing to keep it. Runs before the provider is called. */
  beforeCall?: (ctx: HandlerContext) => LlmRequest | undefined | Promise<LlmRequest | undefined>;
  /** Return one filter per request (or nothing). Runs after `beforeCall`, with the final request. */
  filterText?: (ctx: HandlerContext) => TextFilter | undefined | Promise<TextFilter | undefined>;
};

export type ChatCompletionsOptions = {
  /** The model to call: a fixed id, or a function of the id the client asked for. Default: the client's. */
  model?: string | ((requested: string | undefined) => string) | undefined;
  /** Clock for `created`, in milliseconds. Default `Date.now`. */
  now?: (() => number) | undefined;
  /** Id source for `chatcmpl-...`. Default `crypto.randomUUID`. */
  id?: (() => string) | undefined;
};

export type ChatCompletionsHandler = (request: Request) => Promise<Response>;

const JSON_HEADERS = { 'content-type': 'application/json' } as const;
const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
} as const;

function statusFor(error: OmniError): number {
  switch (error.code) {
    case 'OMNI_LLM_BAD_REQUEST':
    case 'OMNI_LLM_BAD_SCHEMA':
    case 'OMNI_LLM_UNSUPPORTED':
      return 400;
    case 'OMNI_LLM_RATE_LIMITED':
      return 429;
    case 'OMNI_LLM_ABORTED':
      return 499;
    case 'OMNI_LLM_HOOK':
      return 500;
    default:
      return 502;
  }
}

function errorBody(error: OmniError) {
  const type =
    statusFor(error) === 400 ? 'invalid_request_error' : statusFor(error) === 429 ? 'rate_limit_error' : 'api_error';
  return { error: { message: error.message, type, code: error.code, param: null, hint: error.hint } };
}

/** Anything thrown, as an OmniError that is safe to show: unknown errors are not echoed. */
function toOmniError(error: unknown): OmniError {
  if (isOmniError(error)) return error;
  return llmError('OMNI_LLM_PROVIDER', 'The model call failed.', {
    details: { reason: messageOf(error).slice(0, 200) },
  });
}

function errorResponse(error: OmniError): Response {
  const headers: Record<string, string> = { ...JSON_HEADERS };
  const wait = error.details?.retryAfterSeconds;
  if (error.code === 'OMNI_LLM_RATE_LIMITED' && typeof wait === 'number') headers['retry-after'] = String(wait);
  return new Response(JSON.stringify(errorBody(error)), { status: statusFor(error), headers });
}

const FINISH: Record<FinishReason, string> = {
  stop: 'stop',
  length: 'length',
  tool_calls: 'tool_calls',
  content_filter: 'content_filter',
  other: 'stop',
};

function usageBody(u: Usage) {
  return {
    prompt_tokens: u.inputTokens,
    completion_tokens: u.outputTokens,
    total_tokens: u.totalTokens,
    prompt_tokens_details: { cached_tokens: u.cachedInputTokens },
    completion_tokens_details: { reasoning_tokens: u.reasoningTokens },
  };
}

async function hook<T>(name: 'beforeCall' | 'filterText', run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isOmniError(error)) throw error;
    throw llmError('OMNI_LLM_HOOK', `The ${name} hook threw: ${messageOf(error).slice(0, 200)}`, {
      details: { hook: name },
    });
  }
}

/** Serve `POST .../chat/completions` from `provider`. */
export function createChatCompletionsHandler(
  provider: LlmProvider,
  hooks: ChatCompletionsHooks = {},
  options: ChatCompletionsOptions = {},
): ChatCompletionsHandler {
  const now = options.now ?? (() => Date.now());
  const newId = options.id ?? (() => globalThis.crypto.randomUUID());
  const encoder = new TextEncoder();
  const encode = (text: string) => encoder.encode(text);

  return async (http) => {
    const path = new URL(http.url).pathname;
    if (!/\/chat\/completions\/?$/.test(path)) {
      return new Response(
        JSON.stringify({
          error: {
            message: 'Not found. This handler serves /chat/completions.',
            type: 'invalid_request_error',
            code: 'not_found',
          },
        }),
        {
          status: 404,
          headers: JSON_HEADERS,
        },
      );
    }
    if (http.method !== 'POST') {
      return new Response(
        JSON.stringify({ error: { message: 'Use POST.', type: 'invalid_request_error', code: 'method_not_allowed' } }),
        {
          status: 405,
          headers: { ...JSON_HEADERS, allow: 'POST' },
        },
      );
    }
    try {
      let body: unknown;
      try {
        body = await http.json();
      } catch {
        throw llmError('OMNI_LLM_BAD_REQUEST', 'The request body is not valid JSON.', {
          details: { issues: ['body is not JSON'] },
        });
      }
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        throw llmError('OMNI_LLM_BAD_REQUEST', 'The request body must be a JSON object.', {
          details: { issues: ['body is not an object'] },
        });
      }
      const raw = body as Record<string, unknown>;
      const parsed = parseChatBody(raw);
      const requested = parsed.model === '' ? undefined : parsed.model;
      const model = typeof options.model === 'function' ? options.model(requested) : (options.model ?? requested);
      // One signal for the whole call: it fires when the HTTP request is aborted and when the client stops reading
      // the stream, and it reaches the provider so the upstream request is cancelled, not left running.
      const abort = new AbortController();
      if (http.signal.aborted) abort.abort();
      else http.signal.addEventListener('abort', () => abort.abort(), { once: true });
      const base: LlmRequest = { ...parsed, model: model ?? '', signal: abort.signal };
      const ctx: HandlerContext = { http, body: raw, extra: extraOf(raw), request: base };
      const changed =
        hooks.beforeCall === undefined ? undefined : await hook('beforeCall', () => hooks.beforeCall?.(ctx));
      const request: LlmRequest = { ...(changed ?? base), signal: abort.signal };
      const finalCtx: HandlerContext = { ...ctx, request };
      const filter =
        hooks.filterText === undefined ? undefined : await hook('filterText', () => hooks.filterText?.(finalCtx));
      const wantStream = raw.stream === true;
      const includeUsage = isObjectLike(raw.stream_options) && raw.stream_options.include_usage === true;
      const events = provider.stream(request);
      // Pull the first event before answering, so a refusal or a provider error is an HTTP error, not a broken stream.
      let first: IteratorResult<StreamEvent, void>;
      try {
        first = await events.next();
      } catch (error) {
        throw toOmniError(error);
      }
      const meta = { id: `chatcmpl-${newId()}`, created: Math.floor(now() / 1000), model: request.model };
      if (wantStream)
        return sseResponse(events, first, meta, filter ?? undefined, includeUsage, encode, () => abort.abort());
      return await jsonResponse(events, first, meta, filter ?? undefined);
    } catch (error) {
      return errorResponse(toOmniError(error));
    }
  };
}

const isObjectLike = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

type Meta = { id: string; created: number; model: string };

function chunk(meta: Meta, choices: unknown[], usage?: unknown): string {
  const body: Record<string, unknown> = {
    id: meta.id,
    object: 'chat.completion.chunk',
    created: meta.created,
    model: meta.model,
    choices,
  };
  if (usage !== undefined) body.usage = usage;
  return `data: ${JSON.stringify(body)}\n\n`;
}

function toolDelta(e: Extract<StreamEvent, { type: 'tool_call' }>) {
  const fn: Record<string, unknown> = { arguments: e.argumentsDelta };
  if (e.name !== undefined) fn.name = e.name;
  const call: Record<string, unknown> = { index: e.index, function: fn };
  if (e.id !== undefined) {
    call.id = e.id;
    call.type = 'function';
  }
  return call;
}

/** The SSE frames of a reply, as an async generator so cancellation can close the provider stream. */
async function* frames(
  events: AsyncGenerator<StreamEvent, void, undefined>,
  first: IteratorResult<StreamEvent, void>,
  meta: Meta,
  filter: TextFilter | undefined,
  includeUsage: boolean,
): AsyncGenerator<string, void, undefined> {
  let usage: Usage | undefined;
  try {
    yield chunk(meta, [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }]);
    let step = first;
    while (!step.done) {
      const e = step.value;
      if (e.type === 'text') {
        const out = filter === undefined ? e.text : filter.push(e.text);
        if (out !== '') yield chunk(meta, [{ index: 0, delta: { content: out }, finish_reason: null }]);
      } else if (e.type === 'tool_call') {
        yield chunk(meta, [{ index: 0, delta: { tool_calls: [toolDelta(e)] }, finish_reason: null }]);
      } else if (e.type === 'usage') {
        usage = e.usage;
      } else {
        const tail = filter?.flush() ?? '';
        if (tail !== '') yield chunk(meta, [{ index: 0, delta: { content: tail }, finish_reason: null }]);
        yield chunk(meta, [{ index: 0, delta: {}, finish_reason: FINISH[e.reason] }]);
        if (includeUsage && usage !== undefined) yield chunk(meta, [], usageBody(usage));
      }
      step = await events.next();
    }
    yield 'data: [DONE]\n\n';
  } catch (error) {
    const e = toOmniError(error);
    yield `data: ${JSON.stringify(errorBody(e))}\n\n`;
    yield 'data: [DONE]\n\n';
  } finally {
    await events.return();
  }
}

function sseResponse(
  events: AsyncGenerator<StreamEvent, void, undefined>,
  first: IteratorResult<StreamEvent, void>,
  meta: Meta,
  filter: TextFilter | undefined,
  includeUsage: boolean,
  encode: (text: string) => Uint8Array,
  onCancel: () => void,
): Response {
  const source = frames(events, first, meta, filter, includeUsage);
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await source.next();
      if (next.done) controller.close();
      else controller.enqueue(encode(next.value));
    },
    async cancel() {
      // The reader went away: cancel the upstream request first, since a generator that is waiting on the
      // provider only finishes once the provider's call ends. Do not wait for it here.
      onCancel();
      void source.return().catch(() => undefined);
    },
  });
  return new Response(stream, { status: 200, headers: SSE_HEADERS });
}

async function jsonResponse(
  events: AsyncGenerator<StreamEvent, void, undefined>,
  first: IteratorResult<StreamEvent, void>,
  meta: Meta,
  filter: TextFilter | undefined,
): Promise<Response> {
  let text = '';
  const calls = new Map<number, { id: string; name: string; args: string }>();
  let usage: Usage | undefined;
  let reason: FinishReason = 'stop';
  let step = first;
  while (!step.done) {
    const e = step.value;
    if (e.type === 'text') text += filter === undefined ? e.text : filter.push(e.text);
    else if (e.type === 'tool_call') {
      const call = calls.get(e.index) ?? { id: `call_${e.index}`, name: '', args: '' };
      if (e.id !== undefined) call.id = e.id;
      if (e.name !== undefined) call.name = e.name;
      call.args += e.argumentsDelta;
      calls.set(e.index, call);
    } else if (e.type === 'usage') usage = e.usage;
    else reason = e.reason;
    step = await events.next();
  }
  text += filter?.flush() ?? '';
  const message: Record<string, unknown> = { role: 'assistant', content: text === '' && calls.size > 0 ? null : text };
  if (calls.size > 0) {
    message.tool_calls = [...calls.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, c]) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args } }));
  }
  const body: Record<string, unknown> = {
    id: meta.id,
    object: 'chat.completion',
    created: meta.created,
    model: meta.model,
    choices: [{ index: 0, message, finish_reason: FINISH[reason] }],
  };
  if (usage !== undefined) body.usage = usageBody(usage);
  return new Response(JSON.stringify(body), { status: 200, headers: JSON_HEADERS });
}
