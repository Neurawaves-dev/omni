/**
 * The Neurawaves adapter: POST /api/tts (server-sent events) and POST /api/stt
 * with a developer key, per docs/contracts/developer-api.md in the
 * Neurawaves repo. Server-side and CLI only (R14.6): it refuses to run where
 * `window` and `document` exist, sends no Origin, cookie or Sec-Fetch-Site
 * header, and keeps the key in a closure that is never logged, printed or
 * put in an error. Refusals (JSON errors before a stream) cost nothing and
 * `rate_limited` is retried after Retry-After. A stream that closes early is
 * charged in full by the API, so nothing here aborts an accepted stream
 * except the caller's signal or the timeout.
 *
 * It imports no Node module, so a Cloudflare Worker can load it through the
 * `@omni/speech/neurawaves` entry (the studio's voice proxy, T22). Workers
 * have no `process.env`: pass `apiKey` and `baseUrl` there.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { encodeWav } from '@omni/audio';
import { speechError } from '../src/errors.ts';
import { collectStream, decodePcm16 } from '../src/provider/collect.ts';
import { neurawavesEvents, refusedError } from '../src/provider/neurawaves-events.ts';
import { parseSse, streamChunks } from '../src/provider/sse.ts';
import type {
  AudioFormat,
  ProviderCapabilities,
  SpeechEvent,
  SpeechProvider,
  SpeechRequest,
  TranscribeRequest,
  Transcript,
} from '../src/provider/types.ts';

export const NEURAWAVES_BASE_URL = 'https://neurawaves.dev';

/** Optional speech fields of POST /api/tts (tts-api.md, ADR-0027). */
export type NeurawavesSpeechOptions = {
  normalize?: boolean;
  normalizeLoudness?: boolean;
  /** dB, -12 to 12. */
  volume?: number;
  /** 0 to 1. */
  expressiveness?: number;
  /** 0 to 1. */
  topP?: number;
  /** 100 to 300. */
  chunkLength?: number;
  latency?: 'quality' | 'balanced' | 'fast';
  mp3Bitrate?: 64 | 128 | 192;
};

export type NeurawavesOptions = {
  /** Default: the NEURAWAVES_API_KEY environment variable. */
  apiKey?: string;
  /** Default: NEURAWAVES_BASE_URL from the environment, else https://neurawaves.dev. */
  baseUrl?: string;
  /** Default voice id (from GET /api/voices). */
  voice?: string;
  /** "standard" (default) or "expressive". */
  model?: string;
  /** Default "mp3" (decoded with ffmpeg). */
  format?: AudioFormat;
  sampleRate?: number;
  speech?: NeurawavesSpeechOptions;
  /** Retries of `rate_limited` refusals, after Retry-After. Default 2. */
  maxRetries?: number;
  /** Milliseconds per request, stream included. Default 200000 (the API caps generation at 180 s). */
  timeoutMs?: number;
  /** For tests. Default: the global fetch. */
  fetch?: typeof fetch;
  /** For tests. Default: a timer. */
  sleep?: (ms: number) => Promise<void>;
};

const CAPABILITIES: ProviderCapabilities = { directions: true, maxTextBytes: 2000, speed: { min: 0.5, max: 2 } };
const encoder = new TextEncoder();

function inBrowser(): boolean {
  const g = globalThis as { window?: unknown; document?: unknown };
  return typeof g.window !== 'undefined' && typeof g.document !== 'undefined';
}

/** The ISO 639-1 code of a BCP-47 tag, for the STT language hint, or undefined. */
function isoLanguage(tag: string | undefined): string | undefined {
  const primary = tag?.split(/[-_]/)[0]?.toLowerCase();
  return primary !== undefined && /^[a-z]{2}$/.test(primary) ? primary : undefined;
}

const EXTENSIONS: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/ogg': 'ogg',
  'audio/opus': 'ogg',
  'audio/webm': 'webm',
  'audio/flac': 'flac',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
};

/** A multipart/form-data body with a boundary that does not occur in it. */
export function multipartBody(
  fields: { name: string; value: string | { bytes: Uint8Array; filename: string; type: string } }[],
): { body: Uint8Array<ArrayBuffer>; type: string } {
  const files = fields.flatMap((f) => (typeof f.value === 'string' ? [] : [f.value.bytes]));
  const hash = sha256.create();
  for (const bytes of files) hash.update(bytes);
  let boundary = `omni-${bytesToHex(hash.digest()).slice(0, 32)}`;
  const contains = (needle: string) => {
    const n = encoder.encode(needle);
    return files.some((bytes) => {
      outer: for (let i = 0; i + n.length <= bytes.length; i++) {
        for (let k = 0; k < n.length; k++) if (bytes[i + k] !== n[k]) continue outer;
        return true;
      }
      return false;
    });
  };
  for (let n = 0; contains(boundary); n++) boundary = `omni-${n}-${boundary.slice(5, 29)}`;
  const parts: Uint8Array[] = [];
  for (const field of fields) {
    if (typeof field.value === 'string') {
      parts.push(
        encoder.encode(
          `--${boundary}\r\nContent-Disposition: form-data; name="${field.name}"\r\n\r\n${field.value}\r\n`,
        ),
      );
    } else {
      parts.push(
        encoder.encode(
          `--${boundary}\r\nContent-Disposition: form-data; name="${field.name}"; filename="${field.value.filename}"\r\nContent-Type: ${field.value.type}\r\n\r\n`,
        ),
        field.value.bytes,
        encoder.encode('\r\n'),
      );
    }
  }
  parts.push(encoder.encode(`--${boundary}--\r\n`));
  const length = parts.reduce((sum, p) => sum + p.length, 0);
  const body = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    body.set(p, at);
    at += p.length;
  }
  return { body, type: `multipart/form-data; boundary=${boundary}` };
}

/** The Neurawaves voice and transcription provider. Throws OMNI_SPEECH_NO_KEY without a key. */
export function neurawaves(options: NeurawavesOptions = {}): SpeechProvider {
  if (inBrowser()) {
    throw speechError(
      'OMNI_SPEECH_BROWSER',
      'The Neurawaves adapter must not run in a browser; it would expose the key.',
    );
  }
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
  const key = options.apiKey ?? env.NEURAWAVES_API_KEY;
  if (typeof key !== 'string' || key.trim() === '') {
    throw speechError('OMNI_SPEECH_NO_KEY', 'No Neurawaves API key: set NEURAWAVES_API_KEY or pass apiKey.');
  }
  const base = (options.baseUrl ?? env.NEURAWAVES_BASE_URL ?? NEURAWAVES_BASE_URL).replace(/\/+$/, '');
  const fetchFn = options.fetch ?? globalThis.fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const maxRetries = options.maxRetries ?? 2;
  const timeoutMs = options.timeoutMs ?? 200_000;

  /** POST with the key; retries rate_limited; returns a 200 response or throws OMNI_SPEECH_REFUSED. */
  async function post(path: string, body: Uint8Array<ArrayBuffer>, type: string, accept: string, signal?: AbortSignal) {
    const route = `POST ${path}`;
    for (let attempt = 0; ; attempt++) {
      const timeout = AbortSignal.timeout(timeoutMs);
      const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
      let response: Response;
      try {
        response = await fetchFn(`${base}${path}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': type, Accept: accept },
          body,
          signal: combined,
          redirect: 'error',
        });
      } catch (cause) {
        const name = (cause as Error)?.name;
        throw speechError(
          'OMNI_SPEECH_REFUSED',
          `${route} did not get a response: ${name === 'TimeoutError' ? `no answer within ${timeoutMs} ms` : ((cause as Error)?.message ?? 'network error')}.`,
          {
            hint: `Check the network and the base URL (${base}). Nothing was generated, so nothing was charged.`,
            details: { status: 0, code: name === 'TimeoutError' ? 'timeout' : 'network_error' },
          },
        );
      }
      if (response.status === 200) return { response, route, combined };
      let parsed: unknown = null;
      try {
        parsed = await response.json();
      } catch {
        parsed = null;
      }
      const error = refusedError(response.status, parsed, { retryAfter: response.headers.get('retry-after') }, route);
      if (error.details?.code === 'rate_limited' && attempt < maxRetries) {
        const seconds = Number(error.details.retryAfter ?? 5);
        await sleep(Math.min(60, Number.isFinite(seconds) && seconds >= 0 ? seconds : 5) * 1000);
        continue;
      }
      throw error;
    }
  }

  async function* stream(request: SpeechRequest): AsyncGenerator<SpeechEvent> {
    const voice = request.voice ?? options.voice;
    if (voice === undefined || voice === '') {
      throw speechError('OMNI_SPEECH_BAD_OPTIONS', 'Neurawaves needs a voice id: pass voice (or --voice).');
    }
    const bytes = encoder.encode(request.text ?? '').length;
    if (bytes < 1 || bytes > CAPABILITIES.maxTextBytes) {
      throw speechError(
        'OMNI_SPEECH_BAD_OPTIONS',
        `Neurawaves takes 1 to 2000 bytes of text per request, got ${bytes}.`,
      );
    }
    const speech = options.speech ?? {};
    const body: Record<string, unknown> = {
      text: request.text,
      voiceId: voice,
      model: request.model ?? options.model ?? 'standard',
      ...(request.speed === undefined || request.speed === 1 ? {} : { speed: request.speed }),
      ...(request.lang === undefined ? {} : { lang: request.lang }),
      wordTiming: request.wordTiming ?? true,
      format: request.format ?? options.format ?? 'mp3',
      ...((request.sampleRate ?? options.sampleRate) === undefined
        ? {}
        : { sampleRate: request.sampleRate ?? options.sampleRate }),
    };
    for (const [k, v] of Object.entries(speech)) if (v !== undefined) body[k] = v;
    const { response, route } = await post(
      '/api/tts',
      encoder.encode(JSON.stringify(body)),
      'application/json',
      'text/event-stream',
      request.signal,
    );
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('text/event-stream') || response.body === null) {
      await response.body?.cancel().catch(() => undefined);
      throw speechError(
        'OMNI_SPEECH_STREAM_FAILED',
        `${route} answered 200 with ${contentType || 'no content type'}, not an event stream.`,
        {
          details: { kind: 'protocol', contentType },
        },
      );
    }
    yield* neurawavesEvents(parseSse(guardedChunks(response.body, request.signal)));
  }

  /** Body chunks, with a connection that breaks off reported as a cut stream. */
  async function* guardedChunks(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
    try {
      yield* streamChunks(body);
    } catch (cause) {
      if (signal?.aborted === true) throw cause;
      const name = (cause as Error)?.name;
      throw speechError(
        'OMNI_SPEECH_STREAM_CUT',
        name === 'TimeoutError'
          ? `The speech stream took longer than ${timeoutMs} ms.`
          : `The speech stream broke off: ${(cause as Error)?.message ?? 'the connection closed'}.`,
        { cause, details: { reason: name ?? 'unknown' } },
      );
    }
  }

  async function transcribe(request: TranscribeRequest): Promise<Transcript> {
    let audio = request.audio;
    let mime = request.mime;
    if (mime === 'audio/pcm' || mime === 'audio/L16' || mime.startsWith('audio/pcm')) {
      // STT takes containers, not raw PCM: wrap it as WAV.
      audio = encodeWav(decodePcm16(audio, request.sampleRate ?? 44_100), { format: 's16', dither: false });
      mime = 'audio/wav';
    }
    const language = isoLanguage(request.lang);
    const { body, type } = multipartBody([
      { name: 'audio', value: { bytes: audio, filename: `speech.${EXTENSIONS[mime] ?? 'bin'}`, type: mime } },
      { name: 'timestamps', value: 'true' },
      ...(language === undefined ? [] : [{ name: 'language', value: language }]),
      ...(request.duration === undefined
        ? []
        : [{ name: 'duration', value: String(Math.round(request.duration * 1000) / 1000) }]),
    ]);
    const { response, route } = await post('/api/stt', body, type, 'application/json', request.signal);
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch (cause) {
      throw speechError('OMNI_SPEECH_STREAM_FAILED', `${route} answered 200 with a body that is not JSON.`, {
        cause,
        details: { kind: 'protocol' },
      });
    }
    const d = parsed as { text?: unknown; language?: unknown; durationMs?: unknown; turns?: unknown };
    if (!Array.isArray(d?.turns)) {
      throw speechError('OMNI_SPEECH_STREAM_FAILED', `${route} answered without turns; word timings need timestamps.`, {
        details: { kind: 'protocol' },
      });
    }
    const words: Transcript['words'] = [];
    for (const turn of d.turns as { speaker?: unknown; words?: unknown }[]) {
      if (!Array.isArray(turn?.words)) continue;
      for (const w of turn.words as { t?: unknown; s?: unknown; e?: unknown }[]) {
        if (typeof w?.t !== 'string' || typeof w.s !== 'number' || typeof w.e !== 'number') {
          throw speechError('OMNI_SPEECH_STREAM_FAILED', `${route} sent a word that is not { t, s, e }.`, {
            details: { kind: 'protocol' },
          });
        }
        words.push({
          text: w.t,
          start: w.s,
          end: w.e,
          ...(typeof turn.speaker === 'number' ? { speaker: turn.speaker } : {}),
        });
      }
    }
    return {
      text: typeof d.text === 'string' ? d.text : words.map((w) => w.text).join(' '),
      ...(typeof d.language === 'string' ? { language: d.language } : {}),
      ...(typeof d.durationMs === 'number' ? { durationMs: d.durationMs } : {}),
      words,
    };
  }

  return {
    id: 'neurawaves',
    capabilities: CAPABILITIES,
    stream,
    synthesize: (request) => collectStream(stream(request)),
    transcribe,
  };
}
