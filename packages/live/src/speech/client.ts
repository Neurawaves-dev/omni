/**
 * A speech and transcription client over fetch, for pages: it implements
 * @omni/speech's provider interface against an endpoint you configure (your
 * server's route that wraps a voice provider with createSpeechHandler), so
 * the voice's key never reaches the browser and nothing here names a vendor.
 */
import {
  collectStream,
  decodeBase64,
  type ProviderCapabilities,
  parseSse,
  type SpeechEvent,
  type SpeechProvider,
  type SpeechRequest,
  streamChunks,
  type TranscribeRequest,
  type Transcript,
  type VoiceInfo,
  type VoiceQuery,
} from '@omni/speech/core';
import { liveError } from '../errors.ts';
import { SPEECH_PATHS, type WireError } from './wire.ts';

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export type SpeechClientOptions = {
  /** Base URL of the speech routes, for example "/api/voice" or "http://127.0.0.1:8787/voice". */
  endpoint: string;
  /** Default: globalThis.fetch. */
  fetch?: FetchFn;
  /** Extra headers on every request (a session token, say). */
  headers?: Record<string, string>;
  /** What the voice behind the endpoint accepts. Default: no directions, 2,000 bytes, speed 0.5 to 2. */
  capabilities?: Partial<ProviderCapabilities>;
  /** Provider id to report. Default "endpoint". */
  id?: string;
};

const DEFAULT_CAPABILITIES: ProviderCapabilities = {
  directions: false,
  maxTextBytes: 2000,
  speed: { min: 0.5, max: 2 },
};

async function failure(response: Response, what: string) {
  let body: { error?: WireError } | null = null;
  try {
    body = (await response.json()) as { error?: WireError };
  } catch {
    body = null;
  }
  const e = body?.error;
  return liveError(
    'OMNI_LIVE_SPEECH',
    `${what} failed with HTTP ${response.status}${e === undefined ? '' : `: ${e.message}`}.`,
    {
      details: { status: response.status, code: e?.code ?? null, upstream: e?.message ?? null },
      ...(e?.hint === undefined ? {} : { hint: e.hint }),
    },
  );
}

/** A speech provider that talks to `endpoint` over fetch. */
export function speechClient(options: SpeechClientOptions): SpeechProvider {
  const base = options.endpoint.replace(/\/+$/, '');
  const doFetch: FetchFn = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const headers = options.headers ?? {};
  const url = (path: string, query?: Record<string, string | undefined>) => {
    const q = Object.entries(query ?? {}).filter(([, v]) => v !== undefined) as [string, string][];
    return `${base}${path}${q.length === 0 ? '' : `?${new URLSearchParams(q).toString()}`}`;
  };

  async function* stream(request: SpeechRequest): AsyncGenerator<SpeechEvent> {
    const { signal, ...body } = request;
    let response: Response;
    try {
      response = await doFetch(url(SPEECH_PATHS.speech), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream', ...headers },
        body: JSON.stringify(body),
        ...(signal === undefined ? {} : { signal }),
      });
    } catch (cause) {
      if (signal?.aborted === true) throw cause;
      throw liveError('OMNI_LIVE_SPEECH', `Could not reach the speech endpoint ${base}.`, {
        cause,
        details: { status: 0 },
      });
    }
    if (!response.ok || response.body === null) throw await failure(response, 'Speech');
    for await (const e of parseSse(streamChunks(response.body))) {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(e.data) as Record<string, unknown>;
      } catch (cause) {
        throw liveError('OMNI_LIVE_SPEECH', `The speech endpoint sent an event that is not JSON (${e.event}).`, {
          cause,
        });
      }
      switch (e.event) {
        case 'meta':
          yield { type: 'meta', ...(data as Omit<Extract<SpeechEvent, { type: 'meta' }>, 'type'>) };
          break;
        case 'audio': {
          const bytes = decodeBase64(String(data.data ?? ''));
          if (bytes === null) throw liveError('OMNI_LIVE_SPEECH', 'The speech endpoint sent audio that is not base64.');
          yield { type: 'audio', seq: Number(data.seq), mime: String(data.mime ?? ''), bytes };
          break;
        }
        case 'words':
          yield { type: 'words', words: (data.words ?? []) as Extract<SpeechEvent, { type: 'words' }>['words'] };
          break;
        case 'done':
          yield { type: 'done', ...(data as Omit<Extract<SpeechEvent, { type: 'done' }>, 'type'>) };
          return;
        case 'error': {
          const err = data as WireError;
          throw liveError('OMNI_LIVE_SPEECH', `The speech endpoint failed: ${err.message}`, {
            details: { status: err.status ?? 502, code: err.code ?? null },
          });
        }
        default:
        // Unknown events are skipped, so the endpoint can add some.
      }
    }
    throw liveError('OMNI_LIVE_SPEECH', 'The speech stream ended without a done event.');
  }

  return {
    id: options.id ?? 'endpoint',
    capabilities: { ...DEFAULT_CAPABILITIES, ...options.capabilities },
    stream,
    synthesize: (request) => collectStream(stream(request)),
    async transcribe(request: TranscribeRequest): Promise<Transcript> {
      let response: Response;
      try {
        response = await doFetch(url(SPEECH_PATHS.transcribe, { lang: request.lang }), {
          method: 'POST',
          headers: { 'content-type': request.mime, ...headers },
          body: request.audio.slice().buffer,
          ...(request.signal === undefined ? {} : { signal: request.signal }),
        });
      } catch (cause) {
        throw liveError('OMNI_LIVE_SPEECH', `Could not reach the speech endpoint ${base}.`, {
          cause,
          details: { status: 0 },
        });
      }
      if (!response.ok) throw await failure(response, 'Transcription');
      return (await response.json()) as Transcript;
    },
    async voices(query: VoiceQuery = {}): Promise<VoiceInfo[]> {
      const response = await doFetch(
        url(SPEECH_PATHS.voices, {
          lang: query.lang,
          search: query.search,
          limit: query.limit === undefined ? undefined : String(query.limit),
        }),
        { headers },
      );
      if (!response.ok) throw await failure(response, 'Listing voices');
      return (await response.json()) as VoiceInfo[];
    },
  };
}
