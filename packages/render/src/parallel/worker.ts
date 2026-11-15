/**
 * A render worker thread: imports the worker modules (so it has the main
 * thread's node types and drawers), loads CanvasKit once, loads the
 * composition from its source, renders a frame range and encodes it as one
 * closed-GOP chunk (or as numbered PNG files).
 */
import { parentPort, workerData } from 'node:worker_threads';
import { isOmniError } from '@omni/core';
import { canvasKitInfo } from '../canvaskit.ts';
import { type EncodeOptions, openEncoder } from '../encode/encoder.ts';
import type { FfmpegInfo } from '../encode/ffmpeg.ts';
import type { EncoderChoice } from '../encode/hardware.ts';
import { renderError } from '../errors.ts';
import { createFrameRenderer, type FrameRendererOptions } from '../frame-renderer.ts';
import { type CompositionSource, loadComposition } from '../source.ts';
import type { FrameRange } from './chunks.ts';
import { type LoopResult, renderLoop } from './loop.ts';
import { checkWorker, type WorkerExpectations } from './worker-check.ts';

export type WorkerJob = {
  source: CompositionSource;
  /** Worker modules to import first, in order (registerWorkerModule). */
  modules: string[];
  /** Node types and layout pass the main thread has for this composition. */
  expect: WorkerExpectations;
  /** Renderer options that survive structured cloning (no backend, no asset loader function). */
  renderer: Omit<FrameRendererOptions, 'backend' | 'assets'> & { assets?: { baseDir?: string } };
  range: FrameRange;
  encode: Omit<EncodeOptions, 'ffmpeg' | 'choice'>;
  ffmpeg: FfmpegInfo;
  choice: EncoderChoice;
  hashes: boolean;
};

export type SerializedError = { code?: string; message: string; hint?: string; details?: unknown; stack?: string };

export type WorkerMessage =
  | { type: 'progress'; done: number }
  | { type: 'done'; result: LoopResult & { canvaskitLoadMs: number | null } }
  | { type: 'error'; error: SerializedError };

function serialize(error: unknown): SerializedError {
  if (isOmniError(error)) {
    return {
      code: error.code,
      message: error.message,
      hint: error.hint,
      details: error.details,
      ...(error.stack === undefined ? {} : { stack: error.stack }),
    };
  }
  const e = error as Error;
  return { message: e?.message ?? String(error), ...(e?.stack === undefined ? {} : { stack: e.stack }) };
}

async function importModules(modules: readonly string[]): Promise<void> {
  for (const url of modules) {
    try {
      await import(url);
    } catch (cause) {
      throw renderError(
        'OMNI_RENDER_WORKER_MODULE',
        `A render worker could not import the worker module ${url}: ${(cause as Error)?.message ?? cause}`,
        { cause, details: { module: url } },
      );
    }
  }
}

async function main(job: WorkerJob): Promise<void> {
  const port = parentPort;
  if (port === null) throw new Error('worker.ts must run in a worker thread.');
  try {
    await importModules(job.modules);
    // A JSON source is validated as it parses, so check first; a module source may register types itself.
    if (job.source.kind === 'json') checkWorker(job.expect, job.modules);
    const ir = await loadComposition(job.source);
    if (job.source.kind === 'module') checkWorker(job.expect, job.modules);
    const renderer = await createFrameRenderer(ir, job.renderer);
    try {
      const encoder = await openEncoder({ ...job.encode, ffmpeg: job.ffmpeg, choice: job.choice });
      let last = 0;
      const result = await renderLoop(renderer, encoder, job.range, {
        hashes: job.hashes,
        onFrame: (done) => {
          if (done - last >= 10 || done === job.range.end - job.range.start) {
            last = done;
            port.postMessage({ type: 'progress', done } satisfies WorkerMessage);
          }
        },
      });
      port.postMessage({
        type: 'done',
        result: { ...result, canvaskitLoadMs: canvasKitInfo()?.loadMs ?? null },
      } satisfies WorkerMessage);
    } finally {
      renderer.dispose();
    }
  } catch (error) {
    port.postMessage({ type: 'error', error: serialize(error) } satisfies WorkerMessage);
  }
}

await main(workerData as WorkerJob);
