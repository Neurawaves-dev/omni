/**
 * Rendering across worker threads: split the frame range into contiguous
 * chunks, give each worker one (it loads CanvasKit and the composition once,
 * renders its frames and encodes a closed-GOP chunk), then join the chunks
 * with ffmpeg's concat demuxer and mux the audio in.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { OmniError } from '@omni/core';
import { type CodecSpec, chunkExtension } from '../encode/codecs.ts';
import { joinChunks } from '../encode/concat.ts';
import type { AudioInput, EncodeOptions } from '../encode/encoder.ts';
import type { FfmpegInfo } from '../encode/ffmpeg.ts';
import type { EncoderChoice } from '../encode/hardware.ts';
import { renderError } from '../errors.ts';
import type { CompositionSource } from '../source.ts';
import { type FrameRange, splitRange } from './chunks.ts';
import type { LoopResult } from './loop.ts';
import { workerModules } from './modules.ts';
import type { WorkerJob, WorkerMessage } from './worker.ts';
import type { WorkerExpectations } from './worker-check.ts';

export type PoolJob = {
  source: CompositionSource;
  /** What workers must know for this composition (workerExpectations). */
  expect: WorkerExpectations;
  workers: number;
  range: FrameRange;
  spec: CodecSpec;
  output: string;
  renderer: WorkerJob['renderer'];
  encode: Omit<EncodeOptions, 'output' | 'ffmpeg' | 'choice'>;
  ffmpeg: FfmpegInfo;
  choice: EncoderChoice;
  hashes: boolean;
  audio?: AudioInput;
  /** Seconds of video, to cut the audio. */
  duration: number;
  threads?: number;
  workDir?: string;
  onProgress?: (done: number) => void;
};

export type PoolResult = {
  loops: (LoopResult & { canvaskitLoadMs: number | null })[];
  /** Largest single ffmpeg peak (chunk encoders and the join). */
  ffmpegPeak: number | null;
  /** Sum of the chunk encoders' peaks: they run at the same time. */
  ffmpegConcurrent: number | null;
};

type Running = { promise: Promise<WorkerMessage & { type: 'done' }>; worker: Worker };

function revive(error: Extract<WorkerMessage, { type: 'error' }>['error']): Error {
  if (error.code !== undefined) {
    return new OmniError(error.code, error.message, {
      ...(error.hint === undefined ? {} : { hint: error.hint }),
      details: (error.details ?? {}) as Record<string, unknown>,
    });
  }
  return renderError('OMNI_RENDER_WORKER', `A render worker failed: ${error.message}`, {
    details: { stack: error.stack },
  });
}

function startWorker(job: WorkerJob, onProgress: (done: number) => void): Running {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { workerData: job });
  const promise = new Promise<WorkerMessage & { type: 'done' }>((resolve, reject) => {
    let settled = false;
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };
    worker.on('message', (message: WorkerMessage) => {
      if (message.type === 'progress') onProgress(message.done);
      else if (message.type === 'done') settle(() => resolve(message));
      else settle(() => reject(revive(message.error)));
    });
    worker.on('error', (cause) =>
      settle(() => reject(renderError('OMNI_RENDER_WORKER', `A render worker crashed: ${cause.message}`, { cause }))),
    );
    worker.on('exit', (code) =>
      settle(() =>
        reject(renderError('OMNI_RENDER_WORKER', `A render worker exited with code ${code} before finishing.`)),
      ),
    );
  });
  return { promise, worker };
}

/** Render a range in worker threads and write the joined output. */
export async function renderInWorkers(job: PoolJob): Promise<PoolResult> {
  const chunks = splitRange(job.range, job.workers);
  const png = job.spec.container === 'png';
  const workDir = job.workDir ?? (await mkdtemp(join(dirname(job.output), '.omni-chunks-')));
  await mkdir(workDir, { recursive: true });
  try {
    // Fewer x264 threads per chunk save memory at no cost in speed: drawing is the bottleneck (measured in T2).
    const threads = job.threads ?? Math.max(2, Math.min(8, Math.floor(cpus().length / (chunks.length + 1))));
    const files = chunks.map((_, i) =>
      join(workDir, `chunk-${String(i).padStart(3, '0')}${chunkExtension(job.spec, job.output)}`),
    );
    const progress = chunks.map(() => 0);
    const modules = workerModules();
    const running = chunks.map((chunk, i) =>
      startWorker(
        {
          source: job.source,
          modules,
          expect: job.expect,
          renderer: job.renderer,
          range: chunk,
          encode: {
            ...job.encode,
            output: png ? job.output : (files[i] as string),
            chunk: !png,
            threads,
            ...(png ? { startNumber: chunk.start } : {}),
          },
          ffmpeg: job.ffmpeg,
          choice: job.choice,
          hashes: job.hashes,
        },
        (done) => {
          progress[i] = done;
          job.onProgress?.(progress.reduce((sum, v) => sum + v, 0));
        },
      ),
    );
    let loops: PoolResult['loops'];
    try {
      loops = (await Promise.all(running.map((r) => r.promise))).map((m) => m.result);
    } catch (error) {
      await Promise.all(running.map((r) => r.worker.terminate()));
      throw error;
    }
    const peaks = loops.map((l) => l.encode.ffmpegPeakRssBytes ?? 0);
    let ffmpegPeak = Math.max(...peaks) || null;
    if (!png) {
      const joined = await joinChunks({
        ffmpeg: job.ffmpeg,
        spec: job.spec,
        chunks: files,
        output: job.output,
        workDir,
        duration: job.duration,
        ...(job.audio === undefined ? {} : { audio: job.audio }),
      });
      ffmpegPeak = Math.max(ffmpegPeak ?? 0, joined ?? 0) || null;
    }
    return { loops, ffmpegPeak, ffmpegConcurrent: peaks.reduce((sum, v) => sum + v, 0) || null };
  } finally {
    if (job.workDir === undefined) await rm(workDir, { recursive: true, force: true });
  }
}
