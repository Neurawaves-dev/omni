/**
 * Decoding speech audio in Node: WAV and PCM in TypeScript, MP3 and Opus with
 * ffmpeg as an external process (found as @omni/render finds it: the
 * OMNI_FFMPEG variable, else `ffmpeg` on PATH), to mono float32 at the
 * stream's sample rate.
 *
 * MP3 starts late by its priming (see @omni/audio's mp3.ts, which this shares
 * with the browser paths): ffmpeg trims it only when the first frame carries a
 * Xing, Info or VBRI tag, and streamed Neurawaves speech has none, so it
 * decodes 2257 samples (51 ms at 44.1 kHz) late. The decoder drops the
 * priming, so sample 0 is the provider's time 0.
 */
import { type AudioData, trimMp3Priming } from '@omni/audio';
import { findFfmpeg, runProcess } from '@omni/render';
import { speechError } from '../src/errors.ts';
import { pureDecoder } from '../src/provider/collect.ts';
import type { AudioDecoder } from '../src/provider/types.ts';

export { MP3_DECODER_DELAY, MP3_ENCODER_DELAY, type Mp3Priming, mp3Priming } from '@omni/audio';

const DEMUXERS: Record<string, string> = { mp3: 'mp3', opus: 'ogg' };

/** Decodes every Neurawaves format: WAV and PCM directly, MP3 and Opus through ffmpeg, MP3 without its priming. */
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
  const decoded: AudioData = { sampleRate: rate, channels: [new Float32Array(aligned.buffer)] };
  return meta.format === 'mp3' ? trimMp3Priming(decoded, bytes) : decoded;
};
