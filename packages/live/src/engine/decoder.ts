/**
 * The live audio loader for a page: decodes the speech a voice sent. WAV and
 * PCM use the pure decoder (the samples Node would mix); MP3, Opus and the
 * rest go through the page's AudioContext. An MP3's priming (the encoder and
 * decoder delay, 51 ms at 44.1 kHz for streamed Neurawaves speech) is dropped,
 * so every word timing the voice sent lands on its audio and a cue fires on
 * its word (R15.6). Browser-safe.
 */
import { type AudioDecodingContext, decodeAudioBytes } from '@omni/player';
import { type AudioDecoder, pureDecoder } from '@omni/speech/core';

/**
 * A decoder for `omniEngine({ decode })`. `trimPriming: false` keeps the
 * priming, for a browser whose decoder already trims untagged MP3.
 */
export function audioContextDecoder(
  context: AudioDecodingContext,
  options: { trimPriming?: boolean } = {},
): AudioDecoder {
  return (bytes, meta) =>
    meta.format === 'wav' || meta.format === 'pcm'
      ? pureDecoder(bytes, meta)
      : decodeAudioBytes(bytes, 'speech', {
          context,
          ...(options.trimPriming === undefined ? {} : { trimPriming: options.trimPriming }),
        });
}
