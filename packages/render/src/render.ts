/**
 * Offline rendering to a file: evaluate, draw and encode a frame range, in
 * this thread or split across worker threads that each encode a closed-GOP
 * chunk, joined afterwards with ffmpeg's concat demuxer. Reports time per
 * frame and peak memory (R3.3).
 */

import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { type ColorInput, type Composition, type Fps, type FrameInputs, OmniError } from '@omni/core';
import { type CanvasKitInfo, canvasKitInfo } from './canvaskit.ts';
import { type CodecId, checkOutput, chunkExtension, codecForOutput, codecSpec, type Quality } from './encode/codecs.ts';
import { joinChunks } from './encode/concat.ts';
import { type AudioInput, type EncodeOptions, openEncoder, pngPattern } from './encode/encoder.ts';
import { findFfmpeg } from './encode/ffmpeg.ts';
import { type ChooseOptions, chooseEncoder, type EncoderChoice } from './encode/hardware.ts';
import { renderError } from './errors.ts';
import { createFrameRenderer, type LayerCacheOptions, outputGeometry } from './frame-renderer.ts';
import { checkRange, type FrameRange, splitRange } from './parallel/chunks.ts';
import { type LoopResult, renderLoop } from './parallel/loop.ts';
import type { WorkerJob, WorkerMessage } from './parallel/worker.ts';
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
  /** Encoder threads per ffmpeg. Default: ffmpeg's choice alone, CPUs / workers in parallel. */
  threads?: number;
  /** ffmpeg binary. Default: OMNI_FFMPEG, then `ffmpeg` on PATH. */
  ffmpeg?: string;
  /** Where chunks go. Default: a hidden directory next to the output, removed afterwards. */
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

function workerUrl(): URL {
  return new URL('./parallel/worker.ts', import.meta.url);
}

function runWorker(
  job: WorkerJob,
  onProgress: (done: number) => void,
): { promise: Promise<WorkerMessage & { type: 'done' }>; worker: Worker } {
  const worker = new Worker(workerUrl(), { workerData: job });
  const promise = new Promise<WorkerMessage & { type: 'done' }>((resolvePromise, reject) => {
    let settled = false;
    worker.on('message', (message: WorkerMessage) => {
      if (message.type === 'progress') onProgress(message.done);
      else if (message.type === 'done') {
        settled = true;
        resolvePromise(message);
      } else {
        settled = true;
        const e = message.error;
        reject(
          e.code !== undefined
            ? new OmniError(e.code, e.message, {
                ...(e.hint === undefined ? {} : { hint: e.hint }),
                details: (e.details ?? {}) as Record<string, unknown>,
              })
            : renderError('OMNI_RENDER_WORKER', `A render worker failed: ${e.message}`, {
                details: { stack: e.stack },
              }),
        );
      }
    });
    worker.on('error', (cause) => {
      if (settled) return;
      settled = true;
      reject(renderError('OMNI_RENDER_WORKER', `A render worker crashed: ${cause.message}`, { cause }));
    });
    worker.on('exit', (code) => {
      if (settled) return;
      settled = true;
      reject(renderError('OMNI_RENDER_WORKER', `A render worker exited with code ${code} before finishing.`));
    });
  });
  return { promise, worker };
}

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
    const geometry = outputGeometry(ir, options);
    const range = checkRange(
      options.frames === undefined
        ? { start: 0, end: geometry.frameCount }
        : { start: options.frames[0], end: options.frames[1] + 1 },
      geometry.frameCount,
    );
    const total = range.end - range.start;
    const workers = Math.max(1, Math.min(options.workers ?? 1, total));
    if (!Number.isInteger(options.workers ?? 1) || (options.workers ?? 1) < 1) {
      throw renderError('OMNI_RENDER_BAD_OPTIONS', `workers must be a positive integer, got ${options.workers}.`);
    }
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
    const duration = (total * geometry.fps.den) / geometry.fps.num;
    const audio =
      options.audio === undefined
        ? undefined
        : {
            ...options.audio,
            offset: (options.audio.offset ?? 0) + (range.start * geometry.fps.den) / geometry.fps.num,
          };
    const rendererOptions = {
      width: geometry.width,
      height: geometry.height,
      fps: geometry.fps,
      background,
      ...(options.layerCache === undefined ? {} : { layerCache: options.layerCache }),
      ...(options.assets === undefined ? {} : { assets: options.assets }),
      ...(options.inputs === undefined ? {} : { inputs: options.inputs }),
    };
    const baseEncode: Omit<EncodeOptions, 'output'> = {
      width: geometry.width,
      height: geometry.height,
      fps: geometry.fps,
      codec,
      ...(options.quality === undefined ? {} : { quality: options.quality }),
    };
    let loops: LoopResult[];
    let ffmpegPeak: number | null = null;
    let ffmpegConcurrent: number | null = null;
    let ckInfo: RenderResult['canvaskit'];
    if (workers === 1) {
      const renderer = await createFrameRenderer(ir, rendererOptions);
      try {
        const encoder = await openEncoder({
          ...baseEncode,
          output,
          ffmpeg,
          choice,
          ...(audio === undefined ? {} : { audio, duration }),
          ...(options.threads === undefined ? {} : { threads: options.threads }),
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
      ckInfo = canvasKitInfo() ?? { loadMs: null };
    } else {
      const workSource = sourceFor(ir, source);
      const chunks = splitRange(range, workers);
      const workDir = options.workDir ?? (await mkdtemp(join(dirname(output), '.omni-chunks-')));
      await mkdir(workDir, { recursive: true });
      const threads = options.threads ?? Math.max(1, Math.floor(cpus().length / chunks.length));
      const chunkFiles = chunks.map((_, i) =>
        join(workDir, `chunk-${String(i).padStart(3, '0')}${chunkExtension(spec, output)}`),
      );
      const progress = chunks.map(() => 0);
      const running = chunks.map((chunk, i) =>
        runWorker(
          {
            source: workSource,
            renderer: rendererOptions,
            range: chunk,
            encode: {
              ...baseEncode,
              output: spec.container === 'png' ? output : (chunkFiles[i] as string),
              chunk: spec.container !== 'png',
              threads,
              ...(spec.container === 'png' ? { startNumber: chunk.start } : {}),
            },
            ffmpeg,
            choice,
            hashes: options.hashes === true,
          },
          (done) => {
            progress[i] = done;
            sampler.sample();
            options.onProgress?.(
              progress.reduce((s, v) => s + v, 0),
              total,
            );
          },
        ),
      );
      try {
        const messages = await Promise.all(running.map((r) => r.promise));
        loops = messages.map((m) => m.result);
        ckInfo = { loadMs: Math.max(...messages.map((m) => m.result.canvaskitLoadMs ?? 0)) };
      } catch (error) {
        await Promise.all(running.map((r) => r.worker.terminate()));
        throw error;
      }
      const peaks = loops.map((l) => l.encode.ffmpegPeakRssBytes ?? 0);
      ffmpegConcurrent = peaks.reduce((s, v) => s + v, 0) || null;
      ffmpegPeak = Math.max(...peaks) || null;
      if (spec.container !== 'png') {
        const joinPeak = await joinChunks({
          ffmpeg,
          spec,
          chunks: chunkFiles,
          output,
          workDir,
          duration,
          ...(audio === undefined ? {} : { audio }),
        });
        ffmpegPeak = Math.max(ffmpegPeak ?? 0, joinPeak ?? 0) || null;
      }
      if (options.workDir === undefined) await rm(workDir, { recursive: true, force: true });
    }
    const wallMs = now() - started;
    const frameMs = loops.flatMap((l) => l.frameMs);
    const hashes = options.hashes === true ? loops.flatMap((l) => l.hashes ?? []) : null;
    const cache = loops.reduce(
      (acc, l) => ({
        hits: acc.hits + (l.renderer.cache?.hits ?? 0),
        misses: acc.misses + (l.renderer.cache?.misses ?? 0),
        evictions: acc.evictions + (l.renderer.cache?.evictions ?? 0),
        culled: acc.culled + l.renderer.draw.culled,
      }),
      { hits: 0, misses: 0, evictions: 0, culled: 0 },
    );
    const peakRssBytes = sampler.stop();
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
      frameMs: summarize(frameMs),
      peakRssBytes,
      processMaxRssBytes: processMaxRss(),
      ffmpegPeakRssBytes: ffmpegPeak,
      ffmpegConcurrentRssBytes: ffmpegConcurrent,
      hashes,
      layerCache: cache,
      canvaskit: ckInfo,
    };
  } finally {
    sampler.stop();
  }
}
