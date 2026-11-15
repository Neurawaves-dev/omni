/**
 * The voice provider interface (design section 14): `stream` yields meta,
 * audio and words events; `synthesize` collects a stream; `transcribe` turns
 * audio into timed words. The Neurawaves adapter (in @omni/speech/node) maps
 * these to POST /api/tts and POST /api/stt; the fake provider makes
 * deterministic speech-like audio with exact timings for tests.
 */
import type { AudioData } from '@omni/audio';

export type AudioFormat = 'mp3' | 'wav' | 'pcm' | 'opus';

/** A timed word, in seconds from the start of the audio. */
export type SpokenWord = { text: string; start: number; end: number };

export type SpeechRequest = {
  /** The text to speak, with [directions] when the provider supports them. */
  text: string;
  /** Voice id (Neurawaves: from GET /api/voices). */
  voice?: string;
  /** Product model id, for example "standard" or "expressive". */
  model?: string;
  /** 0.5 to 2. Default 1. */
  speed?: number;
  /** BCP-47 language tag. */
  lang?: string;
  /** Ask for word timings. Default true. */
  wordTiming?: boolean;
  format?: AudioFormat;
  sampleRate?: number;
  signal?: AbortSignal;
};

/** The first event of a stream. `timing: "none"` means no words events follow. */
export type MetaEvent = {
  type: 'meta';
  id: string;
  model?: string;
  timing: 'exact' | 'none';
  format: AudioFormat;
  mime: string;
  sampleRate: number;
};

/** Encoded audio bytes, to be appended in `seq` order (0, 1, 2...). */
export type AudioEvent = { type: 'audio'; seq: number; mime: string; bytes: Uint8Array };

/** New timed words. */
export type WordsEvent = { type: 'words'; words: SpokenWord[] };

/** The stream finished. */
export type DoneEvent = {
  type: 'done';
  durationMs?: number;
  /** Credits this request cost, when the provider says. */
  charged?: number;
};

export type SpeechEvent = MetaEvent | AudioEvent | WordsEvent | DoneEvent;

/** A finished synthesis: the encoded audio and its words. */
export type Synthesis = {
  meta: MetaEvent;
  /** The encoded audio, chunks joined in order (a WAV header repaired). */
  bytes: Uint8Array;
  words: SpokenWord[];
  durationMs?: number;
  charged?: number;
};

export type TranscribeRequest = {
  audio: Uint8Array;
  mime: string;
  /** Sample rate of raw PCM audio (`audio/pcm`), which is wrapped as WAV before upload. */
  sampleRate?: number;
  /** BCP-47 tag or ISO 639-1 code, as a hint. */
  lang?: string;
  /** Seconds, when known. */
  duration?: number;
  signal?: AbortSignal;
};

export type Transcript = {
  text: string;
  language?: string;
  durationMs?: number;
  words: (SpokenWord & { speaker?: number })[];
};

export type ProviderCapabilities = {
  /** Directions like [whispers] are passed inline in the text. */
  directions: boolean;
  /** Longest text one request takes, in UTF-8 bytes. */
  maxTextBytes: number;
  /** Speeds the provider accepts. */
  speed: { min: number; max: number };
};

/** A voice a provider offers. */
export type VoiceInfo = {
  id: string;
  name: string;
  /** ISO 639-1 codes the voice speaks. */
  languages: string[];
  tags?: string[];
  /** The provider's default voice for these languages. */
  default?: boolean;
};

export type VoiceQuery = {
  /** Only voices that speak this language (BCP-47 tag or ISO 639-1 code). */
  lang?: string;
  /** Words to look for in the name or tags. */
  search?: string;
  /** At most this many voices. */
  limit?: number;
};

export type SpeechProvider = {
  /** For example "neurawaves" or "fake". */
  readonly id: string;
  readonly capabilities: ProviderCapabilities;
  stream(request: SpeechRequest): AsyncIterable<SpeechEvent>;
  synthesize(request: SpeechRequest): Promise<Synthesis>;
  transcribe?(request: TranscribeRequest): Promise<Transcript>;
  /** The voices this provider offers. */
  voices?(query?: VoiceQuery): Promise<VoiceInfo[]>;
};

/** Decodes encoded speech audio to planar float samples. */
export type AudioDecoder = (
  bytes: Uint8Array,
  meta: Pick<MetaEvent, 'format' | 'mime' | 'sampleRate'>,
) => AudioData | Promise<AudioData>;
