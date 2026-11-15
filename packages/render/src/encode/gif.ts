/**
 * GIF output in two passes over a lossless FFV1 intermediate: `palettegen`
 * builds one 256-color palette for the whole clip, then `paletteuse` maps the
 * frames to it with error-diffusion dithering. Reading the intermediate twice
 * keeps memory flat, where a one-pass split filter would buffer every frame.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { renderError } from '../errors.ts';
import { type FfmpegInfo, ffmpegMessages, parseMaxRss, run } from './ffmpeg.ts';

const HEAD = ['-hide_banner', '-nostats', '-loglevel', 'level+info', '-benchmark', '-y'];

/**
 * Make `output` from frames that `input` (ffmpeg input arguments, for example
 * ['-i', 'frames.mkv'] or a concat list) provides. Returns ffmpeg's peak RSS.
 */
export async function paletteGif(ffmpeg: FfmpegInfo, input: readonly string[], output: string): Promise<number | null> {
  const dir = await mkdtemp(join(dirname(resolve(output)), '.omni-palette-'));
  const palette = join(dir, 'palette.png');
  try {
    const first = await run(ffmpeg.path, [...HEAD, ...input, '-vf', 'palettegen=stats_mode=full', palette]);
    if (first.code !== 0) {
      throw renderError('OMNI_RENDER_ENCODE_FAILED', `GIF palette pass failed: ${ffmpegMessages(first.stderr)}`, {
        details: { stderr: ffmpegMessages(first.stderr) },
      });
    }
    const second = await run(ffmpeg.path, [
      ...HEAD,
      ...input,
      '-i',
      palette,
      '-lavfi',
      '[0:v][1:v]paletteuse=dither=sierra2_4a',
      '-loop',
      '0',
      output,
    ]);
    if (second.code !== 0) {
      throw renderError('OMNI_RENDER_ENCODE_FAILED', `GIF encode pass failed: ${ffmpegMessages(second.stderr)}`, {
        details: { stderr: ffmpegMessages(second.stderr) },
      });
    }
    return Math.max(parseMaxRss(first.stderr) ?? 0, parseMaxRss(second.stderr) ?? 0) || null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
