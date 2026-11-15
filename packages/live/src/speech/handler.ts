/**
 * A fetch handler that serves the speech endpoint from any speech provider:
 * the server side of speechClient. Put it behind a route in a Worker or a
 * local server, with the provider (and its key) on the server only. It
 * checks every text with the spoken-text guard before the provider sees it,
 * and does no authentication: do that in the route around it.
 */
import { isOmniError } from '@omni/core';
import {
  assertSpeakable,
  type GuardOptions,
  type SpeechEvent,
  type SpeechProvider,
  type SpeechRequest,
} from '@omni/speech/core';
import { liveError } from '../errors.ts';
import { SPEECH_PATHS, toBase64, type WireError } from './wire.ts';

export type SpeechHandler = (request: Request) => Promise<Response>;

export type SpeechHandlerOptions = {
  guard?: GuardOptions;
  /** Longest upload to /transcribe, in bytes. Default 25 MB. */
  maxAudioBytes?: number;
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

function errorBody(error: unknown, fallbackStatus: number): { status: number; body: { error: WireError } } {
  if (isOmniError(error)) {
    const details = error.details as { status?: unknown } | undefined;
    const status =
      typeof details?.status === 'number' && details.status >= 400 && details.status < 600
        ? details.status
        : error.code.endsWith('_REFUSED') || error.code.endsWith('_BLOCKED_TEXT') || error.code.endsWith('BAD_OPTIONS')
          ? 400
          : fallbackStatus;
    return { status, body: { error: { code: error.code, message: error.message, hint: error.hint, status } } };
  }
  return {
    status: fallbackStatus,
    body: {
      error: { code: 'OMNI_LIVE_SPEECH', message: (error as Error)?.message ?? String(error), status: fallbackStatus },
    },
  };
}

const bad = (message: string) => {
  const e = liveError('OMNI_LIVE_SPEECH_REQUEST', message);
  return json(400, { error: { code: e.code, message: e.message, hint: e.hint, status: 400 } });
};

/** Serve POST .../speech, POST .../transcribe and GET .../voices from a provider. */
export function createSpeechHandler(provider: SpeechProvider, options: SpeechHandlerOptions = {}): SpeechHandler {
  const maxAudio = options.maxAudioBytes ?? 25 * 1024 * 1024;
  return async (request) => {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');
    if (path.endsWith(SPEECH_PATHS.speech)) {
      if (request.method !== 'POST')
        return json(405, { error: { code: 'OMNI_LIVE_SPEECH_REQUEST', message: 'Use POST.' } });
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return bad('The body is not JSON.');
      }
      if (typeof body !== 'object' || body === null || typeof body.text !== 'string' || body.text.trim() === '') {
        return bad('The body needs a non-empty "text".');
      }
      const speech: SpeechRequest = { text: body.text, signal: request.signal };
      if (typeof body.voice === 'string') speech.voice = body.voice;
      if (typeof body.model === 'string') speech.model = body.model;
      if (typeof body.speed === 'number') speech.speed = body.speed;
      if (typeof body.lang === 'string') speech.lang = body.lang;
      if (typeof body.wordTiming === 'boolean') speech.wordTiming = body.wordTiming;
      let iterator: AsyncIterator<SpeechEvent>;
      try {
        assertSpeakable(speech.text, options.guard);
        iterator = provider.stream(speech)[Symbol.asyncIterator]();
      } catch (error) {
        const { status, body: b } = errorBody(error, 400);
        return json(status, b);
      }
      // Wait for the first event, so refusals are real HTTP statuses.
      let first: IteratorResult<SpeechEvent>;
      try {
        first = await iterator.next();
      } catch (error) {
        const { status, body: b } = errorBody(error, 502);
        return json(status, b);
      }
      const encoder = new TextEncoder();
      const frame = (event: string, data: unknown) =>
        encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          let result = first;
          try {
            while (result.done !== true) {
              const e = result.value;
              if (e.type === 'audio')
                controller.enqueue(frame('audio', { seq: e.seq, mime: e.mime, data: toBase64(e.bytes) }));
              else {
                const { type, ...rest } = e;
                controller.enqueue(frame(type, rest));
              }
              result = await iterator.next();
            }
          } catch (error) {
            controller.enqueue(frame('error', errorBody(error, 502).body.error));
          }
          controller.close();
        },
        async cancel() {
          await iterator.return?.();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
    if (path.endsWith(SPEECH_PATHS.transcribe)) {
      if (request.method !== 'POST')
        return json(405, { error: { code: 'OMNI_LIVE_SPEECH_REQUEST', message: 'Use POST.' } });
      if (provider.transcribe === undefined)
        return json(501, { error: { code: 'OMNI_LIVE_SPEECH', message: 'This voice cannot transcribe.' } });
      const audio = new Uint8Array(await request.arrayBuffer());
      if (audio.length === 0) return bad('The body has no audio.');
      if (audio.length > maxAudio) return bad(`The audio is ${audio.length} bytes; the limit is ${maxAudio}.`);
      try {
        const lang = url.searchParams.get('lang');
        const transcript = await provider.transcribe({
          audio,
          mime: request.headers.get('content-type') ?? 'audio/wav',
          signal: request.signal,
          ...(lang === null ? {} : { lang }),
        });
        return json(200, transcript);
      } catch (error) {
        const { status, body } = errorBody(error, 502);
        return json(status, body);
      }
    }
    if (path.endsWith(SPEECH_PATHS.voices)) {
      if (request.method !== 'GET')
        return json(405, { error: { code: 'OMNI_LIVE_SPEECH_REQUEST', message: 'Use GET.' } });
      const lang = url.searchParams.get('lang');
      const search = url.searchParams.get('search');
      const limit = url.searchParams.get('limit');
      try {
        const voices =
          (await provider.voices?.({
            ...(lang === null ? {} : { lang }),
            ...(search === null ? {} : { search }),
            ...(limit === null ? {} : { limit: Number(limit) }),
          })) ?? [];
        return json(200, voices);
      } catch (error) {
        const { status, body } = errorBody(error, 502);
        return json(status, body);
      }
    }
    return json(404, { error: { code: 'OMNI_LIVE_SPEECH_REQUEST', message: `No speech route at ${url.pathname}.` } });
  };
}
