/**
 * The studio's own routes. Requests carry the session cookie (HttpOnly, so this
 * code never sees it) and, for anything that changes state, the CSRF value the
 * session was created with. A 401 on a request made while signed in means the
 * session ended: `onSessionLost` tells the app, which returns to the sign-in page.
 */
export type ErrorBody = { code?: string; message?: string; hint?: string; details?: Record<string, unknown> };

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly hint: string | undefined;
  readonly retryAfterSeconds: number | undefined;
  readonly details: Record<string, unknown> | undefined;

  constructor(status: number, body: ErrorBody, retryAfter?: number, cause?: unknown) {
    super(body.message ?? `The studio answered HTTP ${status}.`, cause === undefined ? undefined : { cause });
    this.name = 'ApiError';
    this.status = status;
    this.code = body.code ?? 'OMNI_STUDIO_UNKNOWN';
    this.hint = body.hint;
    this.details = body.details;
    this.retryAfterSeconds = retryAfter;
  }
}

/** The error for a failed answer: its status, the studio's `{ error }` body and the Retry-After header. */
export function apiErrorFrom(status: number, error: ErrorBody | undefined, retryAfter: string | null): ApiError {
  const seconds = Number(retryAfter);
  return new ApiError(status, error ?? {}, Number.isFinite(seconds) && seconds > 0 ? seconds : undefined);
}

let csrf = '';
let onSessionLost: (() => void) | null = null;

export const setCsrf = (value: string): void => {
  csrf = value;
};
export const getCsrf = (): string => csrf;
export const setSessionLostHandler = (handler: (() => void) | null): void => {
  onSessionLost = handler;
};

/**
 * A fetch for the studio's own routes: it adds the session's CSRF value to calls that change state, and treats a 401
 * as the end of the session (the page returns to sign-in). The model and voice clients of a lesson use it too, so a
 * session that ends in the middle of a lesson is noticed on the next turn.
 */
export const studioFetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
  const headers = new Headers(init.headers);
  if (csrf !== '' && init.method !== undefined && init.method !== 'GET') headers.set('x-csrf-token', csrf);
  const response = await fetch(input, { ...init, headers, credentials: 'same-origin' });
  if (response.status === 401) onSessionLost?.();
  return response;
};

/** A JSON call to the studio. Sign-in and the first session check also use it: a 401 there is an answer, not an ended session (the handler only acts on a signed-in page). */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  let response: Response;
  try {
    response = await studioFetch(path, { ...init, headers });
  } catch (cause) {
    throw new ApiError(
      0,
      { code: 'OMNI_STUDIO_OFFLINE', message: 'The studio could not be reached.' },
      undefined,
      cause,
    );
  }
  const body = (await response.json().catch(() => ({}))) as T & { error?: ErrorBody };
  if (!response.ok) {
    const retry = Number(response.headers.get('retry-after'));
    const error = new ApiError(
      response.status,
      body.error ?? {},
      Number.isFinite(retry) && retry > 0 ? retry : undefined,
    );
    throw error;
  }
  return body;
}
