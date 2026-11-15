/**
 * One POST with JSON, and every way it can fail mapped to an OMNI_LLM_* error.
 * Provider text and fetch errors go through the redactor, so a key that the
 * provider echoes back in an error body never reaches a message or detail.
 */
import { llmError } from './errors.ts';
import type { Redactor } from './redact.ts';
import { messageOf } from './redact.ts';
import { providerMessage } from './wire/shared.ts';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export type HttpContext = {
  provider: string;
  fetch: FetchLike | undefined;
  redact: Redactor;
};

export function isAbort(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

export function abortedError(provider: string) {
  return llmError('OMNI_LLM_ABORTED', `The ${provider} request was cancelled.`, { details: { provider } });
}

function retryAfter(res: Response): number | undefined {
  const raw = res.headers.get('retry-after');
  if (raw === null) return undefined;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

/** The error for a non-2xx answer. Reads at most the start of the body. */
async function httpError(ctx: HttpContext, res: Response) {
  let text = '';
  try {
    text = (await res.text()).slice(0, 4000);
  } catch {
    // The body is only context for the message.
  }
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Plain text bodies are used as they are.
  }
  const said = ctx.redact(providerMessage(parsed) ?? (text.trim().slice(0, 300) || res.statusText || 'no message'));
  const details = { provider: ctx.provider, status: res.status, providerMessage: said };
  if (res.status === 401 || res.status === 403) {
    return llmError('OMNI_LLM_AUTH', `${ctx.provider} rejected the credentials (HTTP ${res.status}): ${said}`, {
      details,
    });
  }
  if (res.status === 429) {
    const wait = retryAfter(res);
    return llmError('OMNI_LLM_RATE_LIMITED', `${ctx.provider} rate limit (HTTP 429): ${said}`, {
      details: { ...details, ...(wait === undefined ? {} : { retryAfterSeconds: wait }) },
    });
  }
  return llmError('OMNI_LLM_PROVIDER', `${ctx.provider} answered HTTP ${res.status}: ${said}`, {
    details: { ...details, retryable: res.status === 408 || res.status >= 500 },
  });
}

/** POST a JSON body and return the response when it is 2xx with a body. */
export async function postJson(
  ctx: HttpContext,
  url: string,
  headers: Readonly<Record<string, string>>,
  body: unknown,
  signal: AbortSignal,
): Promise<Response> {
  const send = ctx.fetch ?? ((input: string, init: RequestInit) => globalThis.fetch(input, init));
  let res: Response;
  try {
    res = await send(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream', ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal.aborted || isAbort(error)) throw abortedError(ctx.provider);
    const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
    const code = typeof cause?.code === 'string' ? ` (${cause.code})` : '';
    const reason = ctx.redact(`${messageOf(error)}${code}`);
    throw llmError('OMNI_LLM_NETWORK', `Could not reach ${ctx.provider}: ${reason}`, {
      details: { provider: ctx.provider, reason },
    });
  }
  if (!res.ok) throw await httpError(ctx, res);
  if (res.body === null) {
    throw llmError('OMNI_LLM_STREAM', `${ctx.provider} answered without a body.`, {
      details: { provider: ctx.provider },
    });
  }
  return res;
}
