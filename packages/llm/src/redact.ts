/**
 * Keeps credentials out of messages, details and logs. A provider builds one
 * redactor from the secrets it holds; every piece of text that came from the
 * network or from a fetch error goes through it before it reaches an error.
 */

const MIN_SECRET_LENGTH = 6;

/** Shapes that look like credentials even when we were not told them: bearer tokens and `sk-` style keys. */
const GENERIC: readonly (readonly [RegExp, string])[] = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [redacted]'],
  [/\bsk-[A-Za-z0-9_-]{8,}/g, '[redacted]'],
  [/\b(api[_-]?key|x-api-key|token|authorization)(["']?\s*[:=]\s*["']?)[A-Za-z0-9._~+/=-]{8,}/gi, '$1$2[redacted]'],
];

export type Redactor = (text: string) => string;

/** A function that replaces each secret, and anything credential-shaped, with `[redacted]`. */
export function redactor(secrets: readonly (string | undefined)[]): Redactor {
  const list = secrets
    .filter((s): s is string => typeof s === 'string' && s.length >= MIN_SECRET_LENGTH)
    .sort((a, b) => b.length - a.length);
  return (text) => {
    let out = text;
    for (const secret of list) out = out.split(secret).join('[redacted]');
    for (const [re, replacement] of GENERIC) out = out.replace(re, replacement);
    return out;
  };
}

/** The message of anything thrown, as text. */
export function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}
