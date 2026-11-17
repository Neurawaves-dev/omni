/**
 * Session minting through the hosted-engine contract
 * (docs/contracts/hosted-engine.md): `POST {AGENT_ENGINE_URL}/v1/sessions`
 * with the bearer `AGENT_ENGINE_KEY`, answered with `{ id, url, token,
 * expiresAt }`. The adapter behind the URL (private, T21c) turns it into the
 * platform's own API, so nothing here knows the platform. The key never
 * follows a redirect, the call is bounded in time, and the answer is checked
 * before anything is stored or sent to the page.
 */
import type { Env } from '../env.ts';
import { studioError } from '../errors.ts';

export type MintRequest = {
  /**
   * The model endpoint the platform calls: `{baseUrl}/chat/completions` with the bearer `apiKey` (custom mode). Absent
   * in platform mode: the adapter runs the platform's own default model, with model fallback off.
   */
  llm?: { baseUrl: string; apiKey: string; extraBody: Record<string, unknown> };
  /** Client tools, in OpenAI function format. */
  tools: Record<string, unknown>[];
  /** BCP-47 tag of the lesson. */
  language: string;
  voice?: string;
  instructions: string;
  /** The longest the call may run, in seconds (60 to 3,600); the adapter has the platform end the call there. */
  maxDurationSeconds?: number;
};

/** What the page gets to join the call. `expiresAt` is milliseconds since the epoch. */
export type MintedSession = { id: string; url: string; token: string; expiresAt: number };

export const MINT_TIMEOUT_MS = 10_000;

const engineError = (message: string, details: Record<string, unknown>) =>
  studioError('OMNI_STUDIO_ENGINE', message, { details });

/** Mint a hosted-engine session. Throws OMNI_STUDIO_NOT_CONFIGURED or OMNI_STUDIO_ENGINE. */
export async function mintSession(
  env: Pick<Env, 'AGENT_ENGINE_URL' | 'AGENT_ENGINE_KEY'>,
  body: MintRequest,
  options: { fetch?: typeof fetch; timeoutMs?: number } = {},
): Promise<MintedSession> {
  const base = env.AGENT_ENGINE_URL?.trim() ?? '';
  const key = env.AGENT_ENGINE_KEY?.trim() ?? '';
  const missing = [base === '' ? 'AGENT_ENGINE_URL' : null, key === '' ? 'AGENT_ENGINE_KEY' : null].filter(
    (m) => m !== null,
  );
  if (missing.length > 0) {
    throw studioError('OMNI_STUDIO_NOT_CONFIGURED', `The hosted engine is not configured (${missing.join(', ')}).`, {
      details: { missing: missing.join(', ') },
    });
  }
  let url: URL;
  try {
    url = new URL(`${base.replace(/\/+$/, '')}/v1/sessions`);
  } catch {
    throw studioError('OMNI_STUDIO_NOT_CONFIGURED', 'AGENT_ENGINE_URL is not a URL.', {
      details: { missing: 'AGENT_ENGINE_URL' },
    });
  }
  const doFetch = options.fetch ?? fetch;
  let response: Response;
  try {
    response = await doFetch(url.toString(), {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs ?? MINT_TIMEOUT_MS),
    });
  } catch (error) {
    const timeout = (error as { name?: string })?.name === 'TimeoutError';
    throw engineError(
      timeout ? 'The hosted engine did not answer in time.' : 'The hosted engine could not be reached.',
      {
        reason: timeout ? 'timeout' : 'network',
      },
    );
  }
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => undefined);
    throw engineError(`The hosted engine answered with a redirect (${response.status}), which is refused.`, {
      status: response.status,
      reason: 'redirect',
    });
  }
  // The body is never echoed: it is the platform's, and may name it.
  const text = await response.text().catch(() => '');
  if (!response.ok) {
    let code: string | undefined;
    try {
      const parsed = JSON.parse(text) as { error?: { code?: unknown } };
      if (typeof parsed.error?.code === 'string' && /^[\w.-]{1,64}$/.test(parsed.error.code)) code = parsed.error.code;
    } catch {
      // Not JSON.
    }
    throw engineError(`The hosted engine refused to create the session (HTTP ${response.status}).`, {
      status: response.status,
      reason: 'refused',
      ...(code === undefined ? {} : { code }),
    });
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw engineError('The hosted engine answered with a body that is not JSON.', { reason: 'contract' });
  }
  return checkMinted(value);
}

/** The minted session, or OMNI_STUDIO_ENGINE naming the field that breaks the contract. */
export function checkMinted(value: unknown): MintedSession {
  const bad = (field: string) =>
    engineError(`The hosted engine's answer breaks the contract: \`${field}\`.`, { reason: 'contract', field });
  if (typeof value !== 'object' || value === null) throw bad('body');
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || !/^[\w.:-]{1,200}$/.test(v.id)) throw bad('id');
  if (typeof v.url !== 'string' || !/^(?:wss|https):\/\/[^\s]+$/.test(v.url) || v.url.length > 2048) throw bad('url');
  if (typeof v.token !== 'string' || v.token === '' || v.token.length > 8192 || /\s/.test(v.token)) throw bad('token');
  const expires =
    typeof v.expiresAt === 'number' ? v.expiresAt : typeof v.expiresAt === 'string' ? Date.parse(v.expiresAt) : NaN;
  if (!Number.isFinite(expires) || expires <= 0) throw bad('expiresAt');
  // Seconds or milliseconds: anything before 2001 in milliseconds is read as seconds.
  return { id: v.id, url: v.url, token: v.token, expiresAt: expires < 1e12 ? expires * 1000 : expires };
}
