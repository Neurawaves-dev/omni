/**
 * The Neurawaves wire format, without the network: mapping the POST /api/tts
 * event stream (meta, audio, words, then done or error) to provider events,
 * and the typed JSON errors to OMNI_SPEECH_REFUSED. The HTTP adapter lives in
 * @omni/speech/node; this part is browser-safe so a server or Worker proxy
 * (T22) can reuse it. Contract: docs/contracts/developer-api.md and
 * tts-api.md in the Neurawaves repo.
 */
import type { OmniError } from '@omni/core';
import { speechError } from '../errors.ts';
import type { SseEvent } from './sse.ts';
import type { AudioEvent, AudioFormat, MetaEvent, SpeechEvent, SpokenWord } from './types.ts';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX = new Int16Array(128).fill(-1);
for (let i = 0; i < B64.length; i++) B64_INDEX[B64.charCodeAt(i)] = i;
B64_INDEX['-'.charCodeAt(0)] = 62;
B64_INDEX['_'.charCodeAt(0)] = 63;

/** Decode base64 (standard or URL-safe, padding optional). Returns null for invalid input. */
export function decodeBase64(text: string): Uint8Array | null {
  const clean = text.replace(/[\s=]+$/g, '').replace(/\s+/g, '');
  if (clean.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let at = 0;
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    const v = code < 128 ? (B64_INDEX[code] as number) : -1;
    if (v < 0) return null;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (buffer >> bits) & 0xff;
    }
  }
  return out.subarray(0, at);
}

const FORMATS: readonly AudioFormat[] = ['mp3', 'wav', 'pcm', 'opus'];

const protocol = (message: string, details: Record<string, unknown> = {}): OmniError =>
  speechError('OMNI_SPEECH_STREAM_FAILED', message, { details: { kind: 'protocol', ...details } });

function json(event: SseEvent): Record<string, unknown> {
  try {
    const value = JSON.parse(event.data) as unknown;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // Reported below.
  }
  throw protocol(`The "${event.event}" event's data is not a JSON object.`, { event: event.event });
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function metaOf(d: Record<string, unknown>): MetaEvent {
  const format = d.format as AudioFormat;
  if (
    typeof d.id !== 'string' ||
    (d.timing !== 'exact' && d.timing !== 'none') ||
    !FORMATS.includes(format) ||
    typeof d.mime !== 'string' ||
    !finite(d.sampleRate) ||
    d.sampleRate <= 0
  ) {
    throw protocol('The meta event lacks id, timing, format, mime or sampleRate.');
  }
  return {
    type: 'meta',
    id: d.id,
    ...(typeof d.model === 'string' ? { model: d.model } : {}),
    timing: d.timing,
    format,
    mime: d.mime,
    sampleRate: d.sampleRate,
  };
}

function wordsOf(d: Record<string, unknown>): SpokenWord[] {
  if (!Array.isArray(d.words)) throw protocol('A words event has no words list.');
  return d.words.map((w: unknown) => {
    const word = w as { t?: unknown; s?: unknown; e?: unknown };
    if (typeof word?.t !== 'string' || !finite(word.s) || !finite(word.e)) {
      throw protocol('A word is not { t, s, e } with a string and two numbers.');
    }
    return { text: word.t, start: word.s, end: word.e };
  });
}

/**
 * Map the Neurawaves speech stream to provider events. Audio chunks come out
 * in seq order. An `error` event raises OMNI_SPEECH_STREAM_FAILED (the audio
 * so far is incomplete and must be discarded); a stream that closes without
 * `done` or `error` raises OMNI_SPEECH_STREAM_CUT.
 */
export async function* neurawavesEvents(events: AsyncIterable<SseEvent>): AsyncGenerator<SpeechEvent> {
  let meta: MetaEvent | undefined;
  let nextSeq = 0;
  const waiting = new Map<number, AudioEvent>();
  for await (const event of events) {
    if (event.event === 'error') {
      const d = (() => {
        try {
          return json(event);
        } catch {
          return {};
        }
      })();
      const code = typeof d.code === 'string' ? d.code : 'upstream_error';
      const message = typeof d.message === 'string' ? d.message : 'Speech generation failed.';
      throw speechError('OMNI_SPEECH_STREAM_FAILED', `The speech stream failed: ${message}`, {
        details: { kind: 'error-event', code, message },
      });
    }
    if (event.event !== 'meta' && event.event !== 'audio' && event.event !== 'words' && event.event !== 'done') {
      continue; // Unknown events are ignored, for forward compatibility.
    }
    const d = json(event);
    if (event.event === 'meta') {
      if (meta !== undefined) throw protocol('The stream sent a second meta event.');
      meta = metaOf(d);
      yield meta;
      continue;
    }
    if (meta === undefined) throw protocol(`A ${event.event} event came before meta.`, { event: event.event });
    if (event.event === 'audio') {
      if (!Number.isInteger(d.seq) || (d.seq as number) < 0 || typeof d.b64 !== 'string') {
        throw protocol('An audio event is not { seq, mime, b64 }.');
      }
      const bytes = decodeBase64(d.b64);
      if (bytes === null) throw protocol(`Audio chunk ${d.seq as number} is not valid base64.`);
      const seq = d.seq as number;
      if (seq < nextSeq || waiting.has(seq)) throw protocol(`Audio chunk ${seq} arrived twice.`);
      waiting.set(seq, { type: 'audio', seq, mime: typeof d.mime === 'string' ? d.mime : meta.mime, bytes });
      while (waiting.has(nextSeq)) {
        const chunk = waiting.get(nextSeq) as AudioEvent;
        waiting.delete(nextSeq);
        nextSeq++;
        yield chunk;
      }
      continue;
    }
    if (event.event === 'words') {
      yield { type: 'words', words: wordsOf(d) };
      continue;
    }
    // done
    if (waiting.size > 0) {
      throw speechError('OMNI_SPEECH_STREAM_CUT', `Audio chunk ${nextSeq} never arrived.`, {
        details: { missing: nextSeq },
      });
    }
    yield {
      type: 'done',
      ...(finite(d.durationMs) ? { durationMs: d.durationMs } : {}),
      ...(finite(d.charged) ? { charged: d.charged } : {}),
    };
    return;
  }
  throw speechError('OMNI_SPEECH_STREAM_CUT', 'The speech stream closed without a done or error event.', {
    details: { audioChunks: nextSeq },
  });
}

const REFUSAL_HINTS: Record<string, string> = {
  invalid_api_key: 'The key is missing, malformed, unknown or revoked. Check NEURAWAVES_API_KEY; do not retry.',
  api_key_from_browser:
    'The request carried an Origin or Sec-Fetch-Site header, which browsers send. Call the API from a server or the CLI.',
  insufficient_scope: 'The key lacks the scope this route needs (tts or stt). Ask the owner for a key with that scope.',
  model_not_in_plan: "The account's plan does not include this model. Use another model (for example standard).",
  key_cap_reached: "The key's spend cap for the period is reached. It clears at details.resetsAt.",
  rate_limited: 'Too many requests. The adapter retries after Retry-After; raise maxRetries or slow down.',
  credits_exhausted: 'The account has no credits left. They reset at details.resetsAt.',
  quota_exhausted: 'The daily allowance is used up. It resets at details.resetsAt.',
  text_too_long: 'The text is over 2,000 bytes. Narration is split into requests below the limit automatically.',
  voice_not_found: 'The voice id is unknown. List voices with GET /api/voices.',
  invalid_body: 'A request field is not allowed or out of range.',
  spend_breaker_open: 'Generation is paused on the server. Retry later.',
  provider_key_missing: 'Generation is paused on the server. Retry later.',
  api_keys_unavailable: 'API keys are not enabled on this deployment.',
};

/** The OMNI_SPEECH_REFUSED error for a JSON error response `{ error: { code, message, ...extra } }`. */
export function refusedError(
  status: number,
  body: unknown,
  headers: { retryAfter?: string | null } = {},
  route = 'POST /api/tts',
): OmniError {
  const error = (body as { error?: Record<string, unknown> } | null)?.error ?? {};
  const code = typeof error.code === 'string' ? error.code : `http_${status}`;
  const message = typeof error.message === 'string' ? error.message : `The request was refused with status ${status}.`;
  const extra: Record<string, unknown> = {};
  for (const key of ['capLeft', 'resetsAt', 'creditsLeft', 'scope', 'model', 'plan', 'plans']) {
    if (error[key] !== undefined) extra[key] = error[key];
  }
  const retry = headers.retryAfter === undefined || headers.retryAfter === null ? NaN : Number(headers.retryAfter);
  return speechError('OMNI_SPEECH_REFUSED', `${route} was refused (${status} ${code}): ${message}`, {
    ...(REFUSAL_HINTS[code] === undefined ? {} : { hint: REFUSAL_HINTS[code] }),
    details: { status, code, message, ...(Number.isFinite(retry) ? { retryAfter: retry } : {}), ...extra },
  });
}
