/**
 * Joining closed-GOP chunks with ffmpeg's concat demuxer, without re-encoding
 * the video. Audio, when given, is muxed in during the join. Chunks of
 * MP4-family codecs travel in MP4/MOV, whose exact timescales keep frame
 * times uniform across the joins (Matroska rounds them to milliseconds).
 */
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { renderError } from '../errors.ts';
import { audioCodecArgs, type CodecSpec, containerArgs } from './codecs.ts';
import type { AudioInput } from './encoder.ts';
import { type FfmpegInfo, ffmpegMessages, parseMaxRss, run } from './ffmpeg.ts';
import { paletteGif } from './gif.ts';

/** A concat demuxer list for `files`, with quotes escaped. */
export function concatList(files: readonly string[]): string {
  const quote = (path: string): string => `'${resolve(path).replaceAll("'", "'\\''")}'`;
  return `ffconcat version 1.0\n${files.map((f) => `file ${quote(f)}`).join('\n')}\n`;
}

export type JoinOptions = {
  ffmpeg: FfmpegInfo;
  spec: CodecSpec;
  chunks: readonly string[];
  output: string;
  /** Directory for the list file. */
  workDir: string;
  audio?: AudioInput;
  /** Video duration in seconds, to cut the audio. */
  duration: number;
};

/** Join chunks into the output. Returns ffmpeg's peak RSS in bytes. */
export async function joinChunks(options: JoinOptions): Promise<number | null> {
  const { ffmpeg, spec } = options;
  const list = join(options.workDir, 'chunks.ffconcat');
  await writeFile(list, concatList(options.chunks));
  const input = ['-f', 'concat', '-safe', '0', '-i', list];
  if (spec.id === 'gif') return paletteGif(ffmpeg, input, options.output);
  const audio: string[] = [];
  const maps = ['-map', '0:v:0'];
  if (options.audio !== undefined) {
    const codec = audioCodecArgs(spec, options.output, ffmpeg.encoders);
    if (codec === null) throw renderError('OMNI_RENDER_AUDIO', `${spec.id} output cannot carry audio.`);
    const offset = options.audio.offset ?? 0;
    audio.push(
      ...(offset > 0 ? ['-ss', String(offset)] : []),
      '-t',
      String(options.duration),
      '-i',
      resolve(options.audio.path),
    );
    maps.push('-map', '1:a:0', ...codec);
  }
  const args = [
    '-hide_banner',
    '-nostats',
    '-loglevel',
    'level+info',
    '-benchmark',
    '-y',
    ...input,
    ...audio,
    ...maps,
    '-c:v',
    'copy',
    ...containerArgs(options.output, false),
    options.output,
  ];
  const result = await run(ffmpeg.path, args);
  if (result.code !== 0) {
    throw renderError(
      'OMNI_RENDER_ENCODE_FAILED',
      `Joining ${options.chunks.length} chunks failed: ${ffmpegMessages(result.stderr)}`,
      {
        details: { stderr: ffmpegMessages(result.stderr), args },
      },
    );
  }
  return parseMaxRss(result.stderr);
}
