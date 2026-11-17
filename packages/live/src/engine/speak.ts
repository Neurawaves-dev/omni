/**
 * Speech for one unit: synthesize its narration, decode the audio, take word
 * times from the voice (or from transcribing it when the voice gave none),
 * align them to the unit's words and resolve each cue's time inside the
 * unit's audio. Browser-safe.
 */
import type { AudioData } from '@omni/audio';
import {
  type AlignedWord,
  type AudioDecoder,
  alignWords,
  pureDecoder,
  type ResolvedTimed,
  resolveTimed,
  type SpeechProvider,
  type SpokenWord,
  spokenText,
  toMono,
} from '@omni/speech/core';
import { liveError } from '../errors.ts';
import type { CueUnit } from '../stream/cue-stream.ts';

export type UnitSpeech = {
  audio: AudioData;
  duration: number;
  /** Times of the unit's words in its audio. */
  words: AlignedWord[];
  /** Times of the unit's cues and markers in its audio, in the unit's order. */
  timed: ResolvedTimed[];
  transcribed: boolean;
};

export type SpeakOptions = {
  speech: SpeechProvider;
  voice?: string;
  lang: string;
  speed?: number;
  model?: string;
  decode?: AudioDecoder;
  signal: AbortSignal;
};

/** Silence of no length: units with cues but no words. */
export const SILENT: AudioData = { sampleRate: 48_000, channels: [new Float32Array(0)] };

/** Synthesize and time one unit. */
export async function speakUnit(unit: CueUnit, options: SpeakOptions): Promise<UnitSpeech> {
  const timedNodes = unit.cues.map((c) => c.timed);
  if (unit.words.length === 0) {
    return { audio: SILENT, duration: 0, words: [], timed: resolveTimed(timedNodes, [], 0), transcribed: false };
  }
  const { speech, signal } = options;
  let synthesis: Awaited<ReturnType<SpeechProvider['synthesize']>>;
  try {
    synthesis = await speech.synthesize({
      text: spokenText(unit.speech, options.lang),
      lang: options.lang,
      wordTiming: true,
      signal,
      ...(options.voice === undefined ? {} : { voice: options.voice }),
      ...(options.speed === undefined ? {} : { speed: options.speed }),
      ...(options.model === undefined ? {} : { model: options.model }),
    });
  } catch (cause) {
    if (signal.aborted) throw cause;
    throw liveError('OMNI_LIVE_SPEECH', `Speech for "${unit.text}" failed.`, {
      cause,
      details: { status: ((cause as { details?: { status?: number } })?.details?.status ?? null) as number | null },
    });
  }
  const decoded = toMono(await (options.decode ?? pureDecoder)(synthesis.bytes, synthesis.meta));
  const duration = (decoded.channels[0]?.length ?? 0) / decoded.sampleRate;
  let words: SpokenWord[] = synthesis.words;
  let transcribed = false;
  if (synthesis.meta.timing !== 'exact' || words.length === 0) {
    if (speech.transcribe === undefined) {
      throw liveError('OMNI_LIVE_SPEECH', `The voice gave no word timings for "${unit.text}" and cannot transcribe.`);
    }
    const transcript = await speech.transcribe({
      audio: synthesis.bytes,
      mime: synthesis.meta.mime,
      sampleRate: synthesis.meta.sampleRate,
      lang: options.lang,
      duration,
      signal,
    });
    words = transcript.words;
    transcribed = true;
  }
  const alignment = alignWords(
    unit.words.map((w) => w.text),
    words,
    { lang: options.lang, duration },
  );
  return {
    audio: decoded,
    duration,
    words: alignment.words,
    timed: resolveTimed(timedNodes, alignment.words, duration),
    transcribed,
  };
}
