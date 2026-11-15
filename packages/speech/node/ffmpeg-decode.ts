/**
 * Decoding speech audio in Node: WAV and PCM in TypeScript, MP3 and Opus with
 * ffmpeg as an external process (found as @omni/render finds it: the
 * OMNI_FFMPEG variable, else `ffmpeg` on PATH), to mono float32 at the
 * stream's sample rate.
 */
import type { AudioData } from '@omni/audio';
import { findFfmpeg, runProcess } from '@omni/render';
import { speechError } from '../src/errors.ts';
import { pureDecoder } from '../src/provider/collect.ts';
import type { AudioDecoder } from '../src/provider/types.ts';

const DEMUXERS: Record<string, string> = { mp3: 'mp3', opus: 'ogg' };

/** Decodes every Neurawaves format: WAV and PCM directly, MP3 and Opus through ffmpeg. */
export const ffmpegDecoder: AudioDecoder = async (bytes, meta): Promise<AudioData> => {
  if (meta.format === 'wav' || meta.format === 'pcm') return pureDecoder(bytes, meta);
  let ffmpeg: Awaited<ReturnType<typeof findFfmpeg>>;
  try {
    ffmpeg = await findFfmpeg();
  } catch (cause) {
    throw speechError('OMNI_SPEECH_DECODE', `${meta.format} audio needs ffmpeg, which could not be run.`, { cause });
  }
  const rate = meta.sampleRate > 0 ? Math.round(meta.sampleRate) : 48_000;
  const demuxer = DEMUXERS[meta.format];
  const result = await runProcess(
    ffmpeg.path,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      ...(demuxer === undefined ? [] : ['-f', demuxer]),
      '-i',
      'pipe:0',
      '-f',
      'f32le',
      '-ac',
      '1',
      '-ar',
      String(rate),
      'pipe:1',
    ],
    bytes,
  );
  if (result.code !== 0 || result.stdout.length === 0) {
    throw speechError(
      'OMNI_SPEECH_DECODE',
      `ffmpeg could not decode the ${meta.format} audio (exit ${result.code}): ${result.stderr.trim().split('\n').slice(-3).join(' ')}`,
      { details: { format: meta.format, code: result.code } },
    );
  }
  const length = result.stdout.length - (result.stdout.length % 4);
  const aligned = new Uint8Array(length);
  aligned.set(result.stdout.subarray(0, length));
  return { sampleRate: rate, channels: [new Float32Array(aligned.buffer)] };
};
