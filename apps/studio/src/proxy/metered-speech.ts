/**
 * A speech provider that charges the ledger. Speech is reserved at the text's
 * byte price before the request is sent; a finished stream is charged that
 * price (the API bills by bytes), a refusal or an error event costs nothing,
 * and a stream cut short keeps its reservation (the API bills it in full).
 * Transcription is reserved by audio length and settled from the duration the
 * API reports.
 */
import { isOmniError } from '@omni/core';
import {
  collectStream,
  type SpeechEvent,
  type SpeechProvider,
  type SpeechRequest,
  type TranscribeRequest,
  type Transcript,
} from '@omni/speech/core';
import { audioSeconds, estimateSpeech, estimateTranscription } from '../budget/estimate.ts';
import type { Meter } from '../budget/meter.ts';

export type MeteredSpeechOptions = {
  meter: Meter;
  /** Micro-dollars per million bytes of text, by voice model. */
  speechMicrosPerMByte: Record<string, number>;
  transcribeMicrosPerSecond: number;
  onRefusal: (error: unknown) => void;
};

const FREE_BEFORE_START = new Set([
  'OMNI_SPEECH_REFUSED',
  'OMNI_SPEECH_BAD_OPTIONS',
  'OMNI_SPEECH_BLOCKED_TEXT',
  'OMNI_SPEECH_NO_KEY',
]);

function free(error: unknown, started: boolean): boolean {
  if (!isOmniError(error)) return false;
  if (!started && FREE_BEFORE_START.has(error.code)) return true;
  // An `error` event in the stream: the API does not charge for it.
  return error.code === 'OMNI_SPEECH_STREAM_FAILED' && error.details?.kind === 'error-event';
}

export function meteredSpeech(inner: SpeechProvider, o: MeteredSpeechOptions): SpeechProvider {
  async function reserve(kind: 'speech' | 'transcribe', detail: string, micros: number) {
    try {
      return await o.meter.reserve(kind, detail, micros);
    } catch (error) {
      o.onRefusal(error);
      throw error;
    }
  }

  async function* stream(request: SpeechRequest): AsyncGenerator<SpeechEvent> {
    const micros = estimateSpeech(request.text, request.model, o.speechMicrosPerMByte);
    const ticket = await reserve('speech', request.model ?? 'standard', micros);
    let actual: number | null = null;
    let started = false;
    try {
      for await (const event of inner.stream(request)) {
        started = true;
        yield event;
      }
      actual = micros;
    } catch (error) {
      if (free(error, started)) actual = 0;
      throw error;
    } finally {
      await ticket.settle(actual);
    }
  }

  const provider: SpeechProvider = {
    id: inner.id,
    capabilities: inner.capabilities,
    stream,
    synthesize: (request) => collectStream(stream(request)),
  };
  if (inner.transcribe !== undefined) {
    const transcribe = inner.transcribe.bind(inner);
    provider.transcribe = async (request: TranscribeRequest): Promise<Transcript> => {
      const length = audioSeconds(request.audio, request.mime);
      const micros = estimateTranscription(length.seconds, o.transcribeMicrosPerSecond);
      const ticket = await reserve('transcribe', request.mime, micros);
      let actual: number | null = null;
      try {
        const transcript = await transcribe(request);
        actual =
          typeof transcript.durationMs === 'number'
            ? estimateTranscription(transcript.durationMs / 1000, o.transcribeMicrosPerSecond)
            : length.exact
              ? micros
              : null;
        return transcript;
      } catch (error) {
        if (free(error, false)) actual = 0;
        throw error;
      } finally {
        await ticket.settle(actual);
      }
    };
  }
  if (inner.voices !== undefined) provider.voices = inner.voices.bind(inner);
  return provider;
}
