/** The loop shared by in-process and worker renders: render each frame, hash it if asked, and feed the encoder. */
import type { EncodeResult, PipeEncoder } from '../encode/encoder.ts';
import type { FrameRenderer, FrameRendererStats } from '../frame-renderer.ts';
import { frameHash } from '../hash.ts';
import { now } from '../stats.ts';
import type { FrameRange } from './chunks.ts';

export type LoopResult = {
  frames: number;
  /** Per-frame milliseconds: evaluate, draw and read back (not encoding). */
  frameMs: number[];
  /** SHA-256 of each frame in order, when asked for. */
  hashes: string[] | null;
  encode: EncodeResult;
  renderer: FrameRendererStats;
};

export type LoopOptions = {
  hashes?: boolean;
  /** Called after each frame with the number of frames done. */
  onFrame?: (done: number) => void;
};

export async function renderLoop(
  renderer: FrameRenderer,
  encoder: PipeEncoder,
  range: FrameRange,
  options: LoopOptions = {},
): Promise<LoopResult> {
  const frameMs: number[] = [];
  const hashes: string[] | null = options.hashes === true ? [] : null;
  try {
    for (let frame = range.start; frame < range.end; frame++) {
      const start = now();
      const rgba = renderer.render(frame);
      frameMs.push(now() - start);
      hashes?.push(frameHash(rgba));
      await encoder.write(rgba);
      options.onFrame?.(frame - range.start + 1);
    }
    const encode = await encoder.finish();
    return { frames: range.end - range.start, frameMs, hashes, encode, renderer: renderer.stats };
  } catch (error) {
    encoder.abort();
    throw error;
  }
}
