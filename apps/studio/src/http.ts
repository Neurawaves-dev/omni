/** Small HTTP helpers shared by the routes. */
import { studioError } from './errors.ts';

export const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'x-frame-options': 'DENY',
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

/** A copy of a response with extra headers (immutable responses from fetch or a handler are cloned). */
export function withHeaders(response: Response, headers: Record<string, string>): Response {
  if (response.webSocket !== null && response.webSocket !== undefined) return response;
  const out = new Response(response.body, response);
  for (const [k, v] of Object.entries(headers)) if (!out.headers.has(k)) out.headers.set(k, v);
  return out;
}

/** The JSON object body of a request, or OMNI_STUDIO_BAD_REQUEST. Requires a JSON content type. */
export async function readJson(request: Request, maxBytes = 1_000_000): Promise<Record<string, unknown>> {
  const type = request.headers.get('content-type') ?? '';
  if (!/^application\/json\b/i.test(type)) {
    throw studioError('OMNI_STUDIO_BAD_REQUEST', 'Send the body as application/json.', {
      details: { issues: ['content-type is not application/json'] },
    });
  }
  const bytes = await readBytes(request, maxBytes);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw studioError('OMNI_STUDIO_BAD_REQUEST', 'The body is not valid JSON.', { details: { issues: ['not JSON'] } });
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw studioError('OMNI_STUDIO_BAD_REQUEST', 'The body must be a JSON object.', {
      details: { issues: ['not an object'] },
    });
  }
  return value as Record<string, unknown>;
}

/**
 * The body as bytes, refusing more than `maxBytes` with OMNI_STUDIO_TOO_LARGE.
 * A declared Content-Length over the cap is refused before anything is read.
 */
export async function readBytes(request: Request, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(request.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge(maxBytes, declared);
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge(maxBytes, total);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

export const tooLarge = (limitBytes: number, got: number) =>
  studioError('OMNI_STUDIO_TOO_LARGE', `The body is over ${limitBytes} bytes.`, {
    details: { limitBytes, receivedBytes: got },
  });

/** The client address Cloudflare reports (clients cannot set this header on Cloudflare), for login rate limits. */
export function clientIp(request: Request): string {
  return request.headers.get('cf-connecting-ip') ?? 'unknown';
}
