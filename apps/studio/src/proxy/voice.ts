/**
 * The voice proxy: /api/voice/speech, /api/voice/transcribe and
 * /api/voice/voices, the wire of @omni/live's speechClient, served by T21's
 * createSpeechHandler over the Neurawaves adapter with the Worker secret,
 * behind the session, CSRF and the budget ledger. /transcribe also has a size
 * cap and a per-user rate limit.
 */
import { createSpeechHandler } from '@omni/live';
import { neurawaves } from '@omni/speech/neurawaves';
import { hit } from '../auth/rate-limit.ts';
import { authed } from '../auth/routes.ts';
import { meterFor } from '../budget/for-request.ts';
import { errorResponse, studioError } from '../errors.ts';
import { readBytes, tooLarge } from '../http.ts';
import type { Context } from '../router.ts';
import { meteredSpeech } from './metered-speech.ts';

/** Largest /speech body: the API takes 2,000 bytes of text, plus the other fields. */
const MAX_SPEECH_BODY = 16_384;

/**
 * Workers refuse `redirect: 'error'`, which the adapter uses so a key never
 * follows a redirect. Send `manual` instead and refuse any redirect answer.
 */
export const noRedirectFetch: typeof fetch = async (input, init) => {
  const strict = init?.redirect === 'error';
  const response = await fetch(input, strict ? { ...init, redirect: 'manual' } : init);
  if (strict && response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => undefined);
    throw new TypeError(`The voice API answered with a redirect (${response.status}), which is refused.`);
  }
  return response;
};

export async function voiceProxy(ctx: Context): Promise<Response> {
  const session = await authed(ctx);
  const { env, config, request, now } = ctx;
  const op = ctx.url.pathname.split('/').pop();
  const key = env.NEURAWAVES_API_KEY;
  if (key === undefined || key.trim() === '') {
    throw studioError('OMNI_STUDIO_NOT_CONFIGURED', 'The voice key (NEURAWAVES_API_KEY) is not set.', {
      details: { missing: 'NEURAWAVES_API_KEY' },
    });
  }
  let body: Uint8Array<ArrayBuffer> | undefined;
  if (op === 'transcribe') {
    const declared = Number(request.headers.get('content-length') ?? Number.NaN);
    if (Number.isFinite(declared) && declared > config.transcribeMaxBytes) {
      throw tooLarge(config.transcribeMaxBytes, declared);
    }
    await hit(env.DB, `transcribe:${session.user.id}`, config.transcribePerMinute, 60_000, now);
    body = await readBytes(request, config.transcribeMaxBytes);
  } else if (op === 'speech') {
    body = await readBytes(request, MAX_SPEECH_BODY);
  }
  const meter = await meterFor(ctx, session);
  let refusal: unknown;
  const provider = meteredSpeech(
    neurawaves({
      apiKey: key,
      baseUrl: config.voiceBaseUrl,
      ...(config.voice === undefined ? {} : { voice: config.voice }),
      format: config.speechFormat,
      fetch: noRedirectFetch,
    }),
    {
      meter,
      speechMicrosPerMByte: config.speechMicrosPerMByte,
      transcribeMicrosPerSecond: config.transcribeMicrosPerSecond,
      onRefusal: (error) => {
        refusal ??= error;
      },
    },
  );
  const handler = createSpeechHandler(provider, { maxAudioBytes: config.transcribeMaxBytes });
  const forwarded =
    body === undefined
      ? request
      : new Request(request.url, { method: request.method, headers: request.headers, body, signal: request.signal });
  const response = await handler(forwarded);
  return refusal === undefined ? response : errorResponse(refusal);
}
