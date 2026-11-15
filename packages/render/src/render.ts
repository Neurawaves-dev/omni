/**
 * Offline rendering to a file: evaluate, draw and encode a frame range, in
 * this thread or split across worker threads that each encode a closed-GOP
 * chunk, joined afterwards with ffmpeg's concat demuxer. Reports time per
 * frame and peak memory (R3.3).
 */

import { cpus } from 'node:os';
import { resolve } from 'node:path';
import type { ColorInput, Composition, Fps, FrameInputs } from '@omni/core';
import { type CanvasKitInfo, canvasKitInfo } from './canvaskit.ts';
import { type CodecId, checkOutput, codecForOutput, codecSpec, type Quality } from './encode/codecs.ts';
import { type AudioInput, type EncodeOptions, openEncoder, pngPattern } from './encode/encoder.ts';
import { findFfmpeg } from './encode/ffmpeg.ts';
import { type ChooseOptions, chooseEncoder, type EncoderChoice } from './encode/hardware.ts';
import { renderError } from './errors.ts';
import { createFrameRenderer, type LayerCacheOptions, outputGeometry } from './frame-renderer.ts';
import { checkRange, type FrameRange } from './parallel/chunks.ts';
import { type LoopResult, renderLoop } from './parallel/loop.ts';
import { renderInWorkers } from './parallel/pool.ts';
import { workerExpectations } from './parallel/worker-check.ts';
import { type CompositionSource, loadComposition, sourceFor } from './source.ts';
import { now, processMaxRss, RssSampler, summarize, type Timing } from './stats.ts';

export type RenderOptions = {
  output: string;
  /** Default: implied by the output extension (.mp4 h264, .webm vp9, .mov prores, .gif, .png or a directory). */
  codec?: CodecId;
  quality?: Quality;
  /** Inclusive output frame range [first, last]. Default: every frame. */
  frames?: readonly [number, number];
  /** Worker threads. 1 renders in this thread. Default 1. */
  workers?: number;
  width?: number;
  height?: number;
  fps?: number | Fps;
  /** Default: transparent for codecs with alpha (vp9, prores, png), opaque black otherwise. */
  background?: ColorInput | null;
  layerCache?: false | LayerCacheOptions;
  /** Relative asset paths resolve against baseDir (default: the current directory). */
  assets?: { baseDir?: string };
  audio?: AudioInput;
  /** Driver samples (live-bound props). */
  inputs?: FrameInputs;
  /** How workers get the composition. Required with workers > 1 when it has TS expressions. */
  source?: CompositionSource;
  /** Compute the SHA-256 of every frame (costs about 15 ms per 1080p frame). */
  hashes?: boolean;
  /** Encoder threads per ffmpeg. Default: at most 8 in one thread; CPUs / (workers + 1) per chunk in parallel. */
  threads?: number;
  /** ffmpeg binary. Default: OMNI_FFMPEG, then `ffmpeg` on PATH. */
  ffmpeg?: string;
  /** Where chunks and intermediates go. Default: a hidden directory next to the output, removed afterwards. */
  workDir?: string;
  onProgress?: (done: number, total: number) => void;
  /** Replace the hardware trial (tests simulate a failing GPU with it). */
  trial?: ChooseOptions['trial'];
};

export type RenderResult = {
  output: string;
  codec: CodecId;
  encoder: EncoderChoice;
  width: number;
  height: number;
  fps: Fps;
  /** Output frames rendered: [start, end). */
  range: FrameRange;
  frames: number;
  workers: number;
  /** Wall time of the whole render, encoding and joining included. */
  wallMs: number;
  /** wallMs / frames. */
  msPerFrame: number;
  /** Frames per second of wall time. */
  framesPerSecond: number;
  /** Per-frame evaluate, draw and read-back time inside the renderers. */
  frameMs: Timing;
  /** Peak resident memory of this Node process (all threads), sampled during the render. */
  peakRssBytes: number;
  /** This process's lifetime peak RSS (equal to the render's in a fresh CLI process). */
  processMaxRssBytes: number;
  /** Peak RSS of the largest single ffmpeg process. */
  ffmpegPeakRssBytes: number | null;
  /** Sum of the chunk encoders' peaks, an upper bound for ffmpeg memory in use at once. */
  ffmpegConcurrentRssBytes: number | null;
  hashes: string[] | null;
  layerCache: { hits: number; misses: number; evictions: number; culled: number };
  canvaskit: CanvasKitInfo | { loadMs: number | null };
};

/**
 * Encoder threads for a render in one thread. x264 at 1080p takes about 20 MB
 * per frame thread; ffmpeg's default (1.5 per CPU) costs memory, not speed,
 * since drawing is slower than encoding.
 */
const MAX_ENCODER_THREADS = 8;

/** Render a composition (or a source that loads one) to a video file or PNG sequence. */
export async function render(input: Composition | CompositionSource, options: RenderOptions): Promise<RenderResult> {
  const started = now();
  const sampler = new RssSampler();
  try {
    const ir = 'irVersion' in input ? input : await loadComposition(input);
    const source = 'irVersion' in input ? options.source : input;
    const codec = options.codec ?? codecForOutput(options.output);
    const spec = codecSpec(codec);
    checkOutput(spec, options.output);
    if (options.audio !== undefined && spec.audio === null) {
      throw renderError('OMNI_RENDER_AUDIO', `${codec} output cannot carry audio.`);
    }
    const requested = options.workers ?? 1;
    if (!Number.isInteger(requested) || requested < 1) {
      throw renderError('OMNI_RENDER_BAD_OPTIONS', `workers must be a positive integer, got ${requested}.`);
    }
    const geometry = outputGeometry(ir, options);
    const range = checkRange(
      options.frames === undefined
        ? { start: 0, end: geometry.frameCount }
        : { start: options.frames[0], end: options.frames[1] + 1 },
      geometry.frameCount,
    );
    const total = range.end - range.start;
    const workers = Math.min(requested, total);
    const background = options.background === undefined ? (spec.alpha ? null : '#000000') : options.background;
    const ffmpeg = await findFfmpeg(options.ffmpeg);
    const choice = await chooseEncoder(ffmpeg, spec, {
      width: geometry.width,
      height: geometry.height,
      fps: geometry.fps,
      ...(options.quality === undefined ? {} : { quality: options.quality }),
      ...(options.trial === undefined ? {} : { trial: options.trial }),
    });
    const output = resolve(options.output);
    const seconds = (frames: number): number => (frames * geometry.fps.den) / geometry.fps.num;
    const duration = seconds(total);
    const audio =
      options.audio === undefined
        ? undefined
        : { ...options.audio, offset: (options.audio.offset ?? 0) + seconds(range.start) };
    const rendererOptions = {
      width: geometry.width,
      height: geometry.height,
      fps: geometry.fps,
      background,
      ...(options.layerCache === undefined ? {} : { layerCache: options.layerCache }),
      ...(options.assets === undefined ? {} : { assets: options.assets }),
      ...(options.inputs === undefined ? {} : { inputs: options.inputs }),
    };
    const encode: Omit<EncodeOptions, 'output'> = {
      width: geometry.width,
      height: geometry.height,
      fps: geometry.fps,
      codec,
      ...(options.quality === undefined ? {} : { quality: options.quality }),
    };
    let loops: LoopResult[];
    let ffmpegPeak: number | null;
    let ffmpegConcurrent: number | null;
    let canvaskit: RenderResult['canvaskit'];
    if (workers === 1) {
      const renderer = await createFrameRenderer(ir, rendererOptions);
      try {
        const encoder = await openEncoder({
          ...encode,
          output,
          ffmpeg,
          choice,
          ...(audio === undefined ? {} : { audio, duration }),
          threads: options.threads ?? Math.min(MAX_ENCODER_THREADS, cpus().length),
          ...(spec.container === 'png' ? { startNumber: range.start } : {}),
          ...(options.workDir === undefined ? {} : { workDir: options.workDir }),
        });
        const loop = await renderLoop(renderer, encoder, range, {
          hashes: options.hashes === true,
          onFrame: (done) => {
            sampler.sample();
            options.onProgress?.(done, total);
          },
        });
        loops = [loop];
        ffmpegPeak = loop.encode.ffmpegPeakRssBytes;
        ffmpegConcurrent = ffmpegPeak;
      } finally {
        renderer.dispose();
      }
      canvaskit = canvasKitInfo() ?? { loadMs: null };
    } else {
      const pool = await renderInWorkers({
        source: sourceFor(ir, source),
        expect: workerExpectations(ir),
        workers,
        range,
        spec,
        output,
        renderer: rendererOptions,
        encode,
        ffmpeg,
        choice,
        hashes: options.hashes === true,
        duration,
        ...(audio === undefined ? {} : { audio }),
        ...(options.threads === undefined ? {} : { threads: options.threads }),
        ...(options.workDir === undefined ? {} : { workDir: options.workDir }),
        onProgress: (done) => {
          sampler.sample();
          options.onProgress?.(done, total);
        },
      });
      loops = pool.loops;
      ffmpegPeak = pool.ffmpegPeak;
      ffmpegConcurrent = pool.ffmpegConcurrent;
      canvaskit = { loadMs: Math.max(...pool.loops.map((l) => l.canvaskitLoadMs ?? 0)) };
    }
    const wallMs = now() - started;
    const cache = loops.reduce(
      (acc, l) => ({
        hits: acc.hits + (l.renderer.cache?.hits ?? 0),
        misses: acc.misses + (l.renderer.cache?.misses ?? 0),
        evictions: acc.evictions + (l.renderer.cache?.evictions ?? 0),
        culled: acc.culled + l.renderer.draw.culled,
      }),
      { hits: 0, misses: 0, evictions: 0, culled: 0 },
    );
    return {
      output: spec.container === 'png' ? pngPattern(output) : output,
      codec,
      encoder: choice,
      width: geometry.width,
      height: geometry.height,
      fps: geometry.fps,
      range,
      frames: total,
      workers,
      wallMs,
      msPerFrame: wallMs / total,
      framesPerSecond: (total * 1000) / wallMs,
      frameMs: summarize(loops.flatMap((l) => l.frameMs)),
      peakRssBytes: sampler.stop(),
      processMaxRssBytes: processMaxRss(),
      ffmpegPeakRssBytes: ffmpegPeak,
      ffmpegConcurrentRssBytes: ffmpegConcurrent,
      hashes: options.hashes === true ? loops.flatMap((l) => l.hashes ?? []) : null,
      layerCache: cache,
      canvaskit,
    };
  } finally {
    sampler.stop();
  }
}
