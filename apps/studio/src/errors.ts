/**
 * Studio errors. Codes are OMNI_STUDIO_<NAME>; each has an HTTP status, a fix
 * hint and an anchor in docs/agents/errors.md (a test checks both). Error
 * bodies are `{ error: { code, message, hint, type, status, details? } }`, which
 * both OpenAI-style clients (they read `message` and `type`) and Omni's speech
 * client (it reads `code`) understand.
 */
import { type ErrorInfo, isOmniError, OmniError, type OmniErrorOptions } from '@omni/core';

type StudioErrorInfo = ErrorInfo & { status: number };

export const STUDIO_ERRORS = {
  OMNI_STUDIO_UNAUTHENTICATED: {
    status: 401,
    summary: 'The request has no valid session: no cookie, an unknown or expired session, or a disabled account.',
    hint: 'Sign in with POST /api/auth/login, then send the session cookie with every request.',
  },
  OMNI_STUDIO_BAD_LOGIN: {
    status: 401,
    summary: 'The username or the password is wrong.',
    hint: 'Check both. After 5 failures in 15 minutes the account is locked for the rest of that window.',
  },
  OMNI_STUDIO_CSRF: {
    status: 403,
    summary: 'A state-changing request came from another origin, or lacks the session CSRF token.',
    hint: 'Send the `csrf` value from login or GET /api/auth/me in the `x-csrf-token` header, from the studio origin.',
  },
  OMNI_STUDIO_RATE_LIMITED: {
    status: 429,
    summary: 'Too many login failures or uploads to /transcribe in the current window.',
    hint: 'Wait the number of seconds in the Retry-After header (also `details.retryAfterSeconds`).',
  },
  OMNI_STUDIO_BUDGET: {
    status: 402,
    summary: 'The call would cross the spend cap: the studio total, the per-user limit or the per-session limit.',
    hint: 'Read `details.scope` and `details.remainingUsd`. Nothing was sent to the provider. The owner can raise the cap in the config.',
  },
  OMNI_STUDIO_BAD_REQUEST: {
    status: 400,
    summary:
      'The request is malformed: not JSON, a missing or invalid field, an unsupported content type, or media the ledger cannot price.',
    hint: 'Read `details.issues`; docs/agents/studio.md lists every route body.',
  },
  OMNI_STUDIO_TOO_LARGE: {
    status: 413,
    summary: 'An upload is over its size cap (`details.limitBytes`).',
    hint: 'Send shorter audio to /transcribe (16 kHz mono WAV is about 32 KB a second), or a smaller render.',
  },
  OMNI_STUDIO_NOT_FOUND: {
    status: 404,
    summary: 'No such route, or the render or live session does not exist for this user.',
    hint: 'Check the path and the id; other users’ renders and sessions are reported as missing.',
  },
  OMNI_STUDIO_METHOD: {
    status: 405,
    summary: 'The route exists but not for this HTTP method.',
    hint: 'Use the method in the Allow header.',
  },
  OMNI_STUDIO_SESSION_ENDED: {
    status: 410,
    summary: 'The live session has expired.',
    hint: 'Create a new one with POST /api/live/sessions.',
  },
  OMNI_STUDIO_MODEL_NOT_ALLOWED: {
    status: 400,
    summary: 'The model is not in the studio allowlist, or it has no price row to estimate the call with.',
    hint: 'Use a model from `STUDIO_MODELS` (none is set by default), or omit `model` to get the first one.',
  },
  OMNI_STUDIO_NOT_CONFIGURED: {
    status: 503,
    summary:
      'A binding, secret or setting the route needs is missing (the AI binding, a model in `STUDIO_MODELS`, the Neurawaves key, the hosted engine URL or key).',
    hint: 'Set it as in apps/studio/RUNBOOK.md: `wrangler secret put NEURAWAVES_API_KEY` (or AGENT_ENGINE_URL and AGENT_ENGINE_KEY), and the bindings in wrangler.jsonc.',
  },
  OMNI_STUDIO_ENGINE: {
    status: 502,
    summary:
      'The hosted agent engine refused to create the session, failed, timed out, redirected, or answered with a body that breaks the minting contract.',
    hint: 'Read `details.status` and `details.reason`; check AGENT_ENGINE_URL and AGENT_ENGINE_KEY and the adapter behind them (docs/contracts/hosted-engine.md). Nothing was stored.',
  },
  OMNI_STUDIO_CONFIG: {
    status: 500,
    summary: 'A studio variable has an invalid value (`details.name`).',
    hint: 'Fix the variable in wrangler.jsonc `vars`: amounts are positive decimal USD, counts positive integers.',
  },
  OMNI_STUDIO_INTERNAL: {
    status: 500,
    summary: 'An unexpected failure inside the Worker. The message is not echoed, so nothing internal leaks.',
    hint: 'Retry; if it persists, the owner reads the Worker logs (`wrangler tail`).',
  },
} as const satisfies Record<string, StudioErrorInfo>;

export type StudioErrorCode = keyof typeof STUDIO_ERRORS;

/** A studio error with its catalog hint (or a more specific one). */
export function studioError(code: StudioErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { ...options, hint: options.hint ?? STUDIO_ERRORS[code].hint });
}

export function statusOf(error: OmniError): number {
  return (STUDIO_ERRORS as Record<string, StudioErrorInfo>)[error.code]?.status ?? 500;
}

const TYPES: Record<number, string> = {
  400: 'invalid_request_error',
  401: 'authentication_error',
  402: 'insufficient_quota',
  403: 'permission_error',
  404: 'not_found_error',
  405: 'invalid_request_error',
  410: 'not_found_error',
  413: 'invalid_request_error',
  429: 'rate_limit_error',
};

/** The JSON response for an error. Unknown errors become a 500 that does not echo their message. */
export function errorResponse(error: unknown, headers: Record<string, string> = {}): Response {
  const e = isOmniError(error)
    ? error
    : studioError('OMNI_STUDIO_INTERNAL', 'The studio failed to handle the request.');
  const status = statusOf(e);
  const out: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  };
  const retry = e.details?.retryAfterSeconds;
  if (typeof retry === 'number') out['retry-after'] = String(Math.max(1, Math.ceil(retry)));
  if (status === 405 && typeof e.details?.allow === 'string') out.allow = e.details.allow;
  const body = {
    error: {
      code: e.code,
      message: e.message,
      hint: e.hint,
      type: TYPES[status] ?? 'api_error',
      status,
      ...(e.details === undefined ? {} : { details: e.details }),
    },
  };
  return new Response(JSON.stringify(body), { status, headers: out });
}
