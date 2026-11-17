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

/** A fetch that adds the session's CSRF value to calls that change state. The proxies' clients use it too. */
export const studioFetch = (input: string, init: RequestInit = {}): Promise<Response> => {
  const headers = new Headers(init.headers);
  if (csrf !== '' && init.method !== undefined && init.method !== 'GET') headers.set('x-csrf-token', csrf);
  return fetch(input, { ...init, headers, credentials: 'same-origin' });
};

/** A JSON call to the studio. `auth: false` is for sign-in and the first session check, where a 401 is an answer. */
export async function api<T>(path: string, init: RequestInit = {}, options: { auth?: boolean } = {}): Promise<T> {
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
    if (response.status === 401 && options.auth !== false) onSessionLost?.();
    throw error;
  }
  return body;
}
