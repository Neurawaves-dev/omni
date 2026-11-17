/**
 * The chunk cache: `render` through fixed 120-frame chunks that are encoded
 * once, kept on disk under their content key, and joined with ffmpeg's
 * concat demuxer. A chunk's key holds the composition key (IR, files, theme,
 * engine), its frame range, and every encoder setting that changes its
 * bytes (codec, the encoder that was chosen, ffmpeg's version, quality,
 * background, size, frame rate, workers, encoder threads). The join is the
 * same for a hit and a miss, so the output is byte-identical either way.
 *
 * Chunks carry no audio; the audio is muxed during the join, so a new voice
 * track does not redraw a frame. This is built on `render` and `joinChunks`
 * as they are, with no change to @omni/render.
 */
import { mkdir, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Composition } from '@omni/core';
import { hashJson } from '@omni/core';
import {
  type AudioInput,
  canvasKitInfo,
  checkOutput,
  checkRange,
  chooseEncoder,
  codecForOutput,
  codecSpec,
  type FrameRange,
  findFfmpeg,
  joinChunks,
  loadCanvasKit,
  outputGeometry,
  processMaxRss,
  type RenderOptions,
  type RenderResult,
  render,
  summarize,
} from '@omni/render';
import { compositionKey } from './composition-key.ts';
import type { CacheStore } from './store.ts';

/** Frames per cached chunk. Chunks sit on multiples of this, so a shorter render shares chunks with a longer one. */
export const CHUNK_FRAMES = 120;
/** Encoder threads per chunk. Fixed, because x264's output depends on the thread count and a key must not depend on the machine. */
export const ENCODER_THREADS = 4;

export type ChunkEntry = { range: FrameRange; key: string; cached: boolean };

export type ChunkCacheReport = {
  chunks: number;
  hits: number;
  misses: number;
  framesFromCache: number;
  framesDrawn: number;
};

export type CachedRender = RenderResult & { chunkCache: ChunkCacheReport };

export type CacheContext = {
  store: CacheStore;
  /** Asset paths resolve against this folder. */
  baseDir: string;
  /** The scene file, for the files a TS expression can capture values from. */
  sceneFile?: string | undefined;
  /** Frames per chunk (tests use small ones). Default `CHUNK_FRAMES`. */
  chunkFrames?: number;
};

export type ChunkPlan = {
  chunks: ChunkEntry[];
  frames: number;
  cachedFrames: number;
  /** Frames that still have to be drawn: what the cost preview counts. */
  missingFrames: number;
  /** Run the render: draw the missing chunks, join all of them, mux `audio`. */
  run(extra?: { audio?: AudioInput; onProgress?: (done: number, total: number) => void }): Promise<CachedRender>;
};

/** Why an output cannot go through the chunk cache, or undefined when it can. */
export function unsupportedReason(options: Pick<RenderOptions, 'output' | 'codec' | 'hashes'>): string | undefined {
  const spec = codecSpec(options.codec ?? codecForOutput(options.output));
  if (spec.container === 'gif' || spec.container === 'png') return `${spec.id} output is not cut into chunks`;
  if (options.hashes === true) return 'frame hashes need every frame drawn';
  return undefined;
}

/** The chunks of a frame range on a fixed grid. */
export function gridChunks(range: FrameRange, size: number): FrameRange[] {
  const chunks: FrameRange[] = [];
  for (let start = range.start; start < range.end; ) {
    const end = Math.min(range.end, (Math.floor(start / size) + 1) * size);
    chunks.push({ start, end });
    start = end;
  }
  return chunks;
}

const extensionOf = (container: string): string =>
  container === 'webm' ? '.webm' : container === 'mov' ? '.mov' : '.mp4';

/** Work out the chunks of a render and which are already cached. Throws what `render` would for bad options. */
export async function planCachedRender(ir: Composition, options: RenderOptions, ctx: CacheContext): Promise<ChunkPlan> {
  const reason = unsupportedReason(options);
  if (reason !== undefined) throw new Error(`The chunk cache cannot render this: ${reason}.`);
  const codec = options.codec ?? codecForOutput(options.output);
  const spec = codecSpec(codec);
  checkOutput(spec, options.output);
  const geometry = outputGeometry(ir, options);
  const range = checkRange(
    options.frames === undefined
      ? { start: 0, end: geometry.frameCount }
      : { start: options.frames[0], end: options.frames[1] + 1 },
    geometry.frameCount,
  );
  const total = range.end - range.start;
  const workers = options.workers ?? 1;
  const ffmpeg = await findFfmpeg(options.ffmpeg);
  const choice = await chooseEncoder(ffmpeg, spec, {
    width: geometry.width,
    height: geometry.height,
    fps: geometry.fps,
    ...(options.quality === undefined ? {} : { quality: options.quality }),
    ...(options.trial === undefined ? {} : { trial: options.trial }),
  });
  await loadCanvasKit();
  const composition = compositionKey(ir, {
    baseDir: ctx.baseDir,
    sceneFile: ctx.sceneFile,
    canvaskit: canvasKitInfo()?.version ?? 'unknown',
  });
  const background = options.background === undefined ? (spec.alpha ? null : '#000000') : options.background;
  const encoding = {
    codec,
    encoder: choice.encoder,
    ffmpeg: ffmpeg.version,
    quality: options.quality ?? {},
    background,
    width: geometry.width,
    height: geometry.height,
    fps: geometry.fps,
    workers,
    threads: ENCODER_THREADS,
  };
  const size = ctx.chunkFrames ?? CHUNK_FRAMES;
  const ext = extensionOf(spec.container);
  const chunks = gridChunks(range, size).map((r): ChunkEntry => {
    const key = hashJson(['omni.chunk.v1', composition, encoding, [r.start, r.end], size]);
    return { range: r, key, cached: ctx.store.has('chunks', key) };
  });
  const cachedFrames = chunks.filter((c) => c.cached).reduce((n, c) => n + c.range.end - c.range.start, 0);

  const run: ChunkPlan['run'] = async (extra = {}) => {
    const started = performance.now();
    const output = resolve(options.output);
    await mkdir(dirname(output), { recursive: true });
    const drawn: RenderResult[] = [];
    let done = 0;
    for (const chunk of chunks) {
      const frames = chunk.range.end - chunk.range.start;
      if (!chunk.cached) {
        const scratch = await ctx.store.scratch();
        try {
          drawn.push(
            await render(ir, {
              ...(options.codec === undefined ? {} : { codec: options.codec }),
              ...(options.quality === undefined ? {} : { quality: options.quality }),
              ...(options.width === undefined ? {} : { width: options.width }),
              ...(options.height === undefined ? {} : { height: options.height }),
              ...(options.fps === undefined ? {} : { fps: options.fps }),
              ...(options.background === undefined ? {} : { background: options.background }),
              ...(options.layerCache === undefined ? {} : { layerCache: options.layerCache }),
              ...(options.assets === undefined ? {} : { assets: options.assets }),
              ...(options.inputs === undefined ? {} : { inputs: options.inputs }),
              ...(options.source === undefined ? {} : { source: options.source }),
              ...(options.ffmpeg === undefined ? {} : { ffmpeg: options.ffmpeg }),
              ...(options.trial === undefined ? {} : { trial: options.trial }),
              output: join(scratch, `chunk${ext}`),
              frames: [chunk.range.start, chunk.range.end - 1],
              workers,
              threads: ENCODER_THREADS,
              onProgress: (d) => extra.onProgress?.(done + d, total),
            }),
          );
        } catch (error) {
          await rm(scratch, { recursive: true, force: true });
          throw error;
        }
        await ctx.store.commit('chunks', chunk.key, scratch);
      }
      done += frames;
      extra.onProgress?.(done, total);
    }
    const seconds = (n: number): number => (n * geometry.fps.den) / geometry.fps.num;
    const audio =
      extra.audio === undefined
        ? undefined
        : { ...extra.audio, offset: (extra.audio.offset ?? 0) + seconds(range.start) };
    const workDir = await ctx.store.scratch();
    let joinPeak: number | null;
    try {
      joinPeak = await joinChunks({
        ffmpeg,
        spec,
        chunks: chunks.map((c) => join(ctx.store.entryDir('chunks', c.key), `chunk${ext}`)),
        output,
        workDir,
        duration: seconds(total),
        ...(audio === undefined ? {} : { audio }),
      });
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
    const wallMs = performance.now() - started;
    const drawnFrames = drawn.reduce((n, r) => n + r.frames, 0);
    const frameMs = summarize([]);
    if (drawnFrames > 0) {
      frameMs.mean = drawn.reduce((n, r) => n + r.frameMs.mean * r.frames, 0) / drawnFrames;
      frameMs.p50 = Math.max(...drawn.map((r) => r.frameMs.p50));
      frameMs.p95 = Math.max(...drawn.map((r) => r.frameMs.p95));
      frameMs.max = Math.max(...drawn.map((r) => r.frameMs.max));
    }
    const peaks = drawn.map((r) => r.ffmpegPeakRssBytes ?? 0);
    const concurrent = drawn.map((r) => r.ffmpegConcurrentRssBytes ?? 0);
    const sum = (pick: (r: RenderResult) => number): number => drawn.reduce((n, r) => n + pick(r), 0);
    return {
      output,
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
      frameMs,
      peakRssBytes: Math.max(0, ...drawn.map((r) => r.peakRssBytes)),
      processMaxRssBytes: processMaxRss(),
      ffmpegPeakRssBytes: Math.max(joinPeak ?? 0, ...peaks) || null,
      ffmpegConcurrentRssBytes: Math.max(0, ...concurrent) || null,
      hashes: null,
      layerCache: {
        hits: sum((r) => r.layerCache.hits),
        misses: sum((r) => r.layerCache.misses),
        evictions: sum((r) => r.layerCache.evictions),
        culled: sum((r) => r.layerCache.culled),
      },
      canvaskit: canvasKitInfo() ?? { loadMs: null },
      chunkCache: {
        chunks: chunks.length,
        hits: chunks.length - drawn.length,
        misses: drawn.length,
        framesFromCache: total - drawnFrames,
        framesDrawn: drawnFrames,
      },
    };
  };

  return { chunks, frames: total, cachedFrames, missingFrames: total - cachedFrames, run };
}
