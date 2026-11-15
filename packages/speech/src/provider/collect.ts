/**
 * Collecting a speech stream into a Synthesis, repairing streamed WAV
 * headers, and decoding the formats that need no ffmpeg (WAV and raw PCM).
 * Browser-safe.
 */
import { type AudioData, decodeWav } from '@omni/audio';
import { speechError } from '../errors.ts';
import type { AudioDecoder, AudioEvent, MetaEvent, SpeechEvent, SpokenWord, Synthesis } from './types.ts';

/** Join audio chunks in seq order; a missing seq means the stream lost data. */
export function joinAudio(chunks: readonly AudioEvent[]): Uint8Array {
  const sorted = [...chunks].sort((a, b) => a.seq - b.seq);
  let length = 0;
  sorted.forEach((c, i) => {
    if (c.seq !== i) {
      throw speechError('OMNI_SPEECH_STREAM_CUT', `Audio chunk ${i} is missing (got seq ${c.seq}).`, {
        details: { expected: i, got: c.seq },
      });
    }
    length += c.bytes.length;
  });
  const out = new Uint8Array(length);
  let at = 0;
  for (const c of sorted) {
    out.set(c.bytes, at);
    at += c.bytes.length;
  }
  return out;
}

/**
 * Fix the sizes in a WAV header written before the length was known (the
 * RIFF size and the data chunk size), in place. Returns the same bytes.
 */
export function repairWav(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 12) return bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) =>
    String.fromCharCode(bytes[at] ?? 0, bytes[at + 1] ?? 0, bytes[at + 2] ?? 0, bytes[at + 3] ?? 0);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return bytes;
  view.setUint32(4, bytes.length - 8, true);
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    if (id === 'data') {
      const real = bytes.length - (offset + 8);
      if (size !== real) view.setUint32(offset + 4, real, true);
      break;
    }
    offset += 8 + size + (size % 2);
  }
  return bytes;
}

/** Collect a stream: meta first, audio and words in between, then done. */
export async function collectStream(events: AsyncIterable<SpeechEvent>): Promise<Synthesis> {
  let meta: MetaEvent | undefined;
  const chunks: AudioEvent[] = [];
  const words: SpokenWord[] = [];
  let done: Extract<SpeechEvent, { type: 'done' }> | undefined;
  for await (const event of events) {
    if (event.type === 'meta') meta = event;
    else if (event.type === 'audio') chunks.push(event);
    else if (event.type === 'words') words.push(...event.words);
    else if (event.type === 'done') done = event;
  }
  if (meta === undefined || done === undefined) {
    throw speechError('OMNI_SPEECH_STREAM_CUT', 'The speech stream ended without its meta or done event.');
  }
  let bytes = joinAudio(chunks);
  if (meta.format === 'wav') bytes = repairWav(bytes);
  return {
    meta,
    bytes,
    words,
    ...(done.durationMs === undefined ? {} : { durationMs: done.durationMs }),
    ...(done.charged === undefined ? {} : { charged: done.charged }),
  };
}

/** Raw 16-bit little-endian mono PCM to planar float audio. */
export function decodePcm16(bytes: Uint8Array, sampleRate: number): AudioData {
  const frames = Math.floor(bytes.length / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) out[i] = view.getInt16(i * 2, true) / 32768;
  return { sampleRate, channels: [out] };
}

/** Mix any channel count down to one channel. */
export function toMono(data: AudioData): AudioData {
  if (data.channels.length <= 1) return data;
  const frames = data.channels[0]?.length ?? 0;
  const out = new Float32Array(frames);
  for (const ch of data.channels) for (let i = 0; i < frames; i++) out[i] = (out[i] as number) + (ch[i] as number);
  const g = 1 / data.channels.length;
  for (let i = 0; i < frames; i++) out[i] = (out[i] as number) * g;
  return { sampleRate: data.sampleRate, channels: [out] };
}

/** Decodes WAV and PCM without ffmpeg; MP3 and Opus raise OMNI_SPEECH_DECODE (use @omni/speech/node). */
export const pureDecoder: AudioDecoder = (bytes, meta) => {
  if (meta.format === 'wav' || meta.mime === 'audio/wav' || meta.mime === 'audio/x-wav') {
    try {
      const wav = decodeWav(bytes, 'speech audio');
      return toMono({ sampleRate: wav.sampleRate, channels: wav.channels });
    } catch (cause) {
      throw speechError('OMNI_SPEECH_DECODE', `The speech WAV could not be decoded: ${(cause as Error).message}`, {
        cause,
      });
    }
  }
  if (meta.format === 'pcm') return decodePcm16(bytes, meta.sampleRate);
  throw speechError(
    'OMNI_SPEECH_DECODE',
    `${meta.format} audio (${meta.mime}) needs ffmpeg to decode; use @omni/speech/node, or ask for "wav" or "pcm".`,
    { details: { format: meta.format, mime: meta.mime } },
  );
};
