/**
 * The omni CLI. T2 ships `omni render` and `omni presets`; the rest of the
 * agent surface (init, check, MCP server, docs index) arrives with T19.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isOmniError, type Json } from '@omni/core';
import {
  CODEC_IDS,
  type CodecId,
  fitsPreset,
  getPreset,
  listPresets,
  loadComposition,
  moduleSource,
  outputGeometry,
  type Preset,
  parseFrameRange,
  type RenderOptions,
  type RenderResult,
  render,
  renderError,
} from '@omni/render';

export type Io = {
  stdout(text: string): void;
  stderr(text: string): void;
  cwd: string;
  isTTY: boolean;
};

export const USAGE = `Usage:
  omni render <module.ts> -o <file> [options]
  omni presets

The module default-exports a composition, or a function that returns one
(it receives { preset, width, height, fps } when --preset is given).

Render options:
  -o, --output <file>    .mp4 .mov .webm .gif, or a directory or name-%05d.png for PNG frames
      --codec <id>       ${CODEC_IDS.join(', ')}
                         (default: from the extension; *-nvenc fall back to software if NVENC fails)
      --workers <n>      worker threads, each rendering one chunk (default 1)
      --frames <a-b>     inclusive frame range, for example 0-89 (default: all)
      --preset <id>      output format, for example 16:9-1080p30 or 9:16-1080p30 (see omni presets)
      --audio <file>     WAV to mux in (cut to the video)
      --crf <n>          quality: CRF for x264, x265, SVT-AV1 and VP9, CQ for NVENC
      --lossless         lossless video (h264, hevc, vp9, png)
      --background <c>   color behind the frame, or "none" (default: black; none for vp9, prores, png)
      --no-cache         draw everything directly, without cached layers
      --export <name>    use a named export instead of the default
      --hashes           print the SHA-256 of every frame (with --json)
      --json             print the result as JSON
`;

export type RenderArgs = {
  module: string;
  output: string;
  codec?: CodecId;
  workers: number;
  frames?: string;
  preset?: string;
  audio?: string;
  crf?: number;
  lossless: boolean;
  background?: string | null;
  cache: boolean;
  exportName?: string;
  hashes: boolean;
  json: boolean;
};

class UsageError extends Error {}

function positiveInt(value: string | undefined, name: string, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`--${name} must be a positive integer, got "${value}".`);
  return n;
}

/** Parse `omni render` arguments. Throws a usage error with a message. */
export function parseRenderArgs(args: readonly string[]): RenderArgs {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        output: { type: 'string', short: 'o' },
        codec: { type: 'string' },
        workers: { type: 'string' },
        frames: { type: 'string' },
        preset: { type: 'string' },
        audio: { type: 'string' },
        crf: { type: 'string' },
        lossless: { type: 'boolean' },
        background: { type: 'string' },
        'no-cache': { type: 'boolean' },
        export: { type: 'string' },
        hashes: { type: 'boolean' },
        json: { type: 'boolean' },
      },
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  const v = values as Record<string, string | boolean | undefined>;
  if (positionals.length !== 1)
    throw new UsageError('Give exactly one module, for example: omni render scene.ts -o out.mp4');
  if (typeof v.output !== 'string') throw new UsageError('Missing -o <file>.');
  const codec = v.codec as string | undefined;
  if (codec !== undefined && !(CODEC_IDS as readonly string[]).includes(codec)) {
    throw new UsageError(`Unknown codec "${codec}". Use one of: ${CODEC_IDS.join(', ')}.`);
  }
  let crf: number | undefined;
  if (typeof v.crf === 'string') {
    crf = Number(v.crf);
    if (!Number.isFinite(crf) || crf < 0) throw new UsageError(`--crf must be a number >= 0, got "${v.crf}".`);
  }
  const background = typeof v.background === 'string' ? (v.background === 'none' ? null : v.background) : undefined;
  return {
    module: positionals[0] as string,
    output: v.output,
    ...(codec === undefined ? {} : { codec: codec as CodecId }),
    workers: positiveInt(v.workers as string | undefined, 'workers', 1),
    ...(typeof v.frames === 'string' ? { frames: v.frames } : {}),
    ...(typeof v.preset === 'string' ? { preset: v.preset } : {}),
    ...(typeof v.audio === 'string' ? { audio: v.audio } : {}),
    ...(crf === undefined ? {} : { crf }),
    lossless: v.lossless === true,
    ...(background === undefined ? {} : { background }),
    cache: v['no-cache'] !== true,
    ...(typeof v.export === 'string' ? { exportName: v.export } : {}),
    hashes: v.hashes === true,
    json: v.json === true,
  };
}

const mb = (bytes: number | null): string => (bytes === null ? 'n/a' : `${Math.round(bytes / (1024 * 1024))} MB`);

/** A short human summary of a render. */
export function summary(result: RenderResult, cwd: string): string {
  const where = result.output.startsWith(`${cwd}/`) ? result.output.slice(cwd.length + 1) : result.output;
  const enc = result.encoder;
  const fallback = enc.fallback === undefined ? '' : ` (fell back from ${enc.fallback.from}: ${enc.fallback.reason})`;
  const fps = result.fps.den === 1 ? `${result.fps.num}` : `${result.fps.num}/${result.fps.den}`;
  return [
    `Rendered ${where}`,
    `  ${result.frames} frames, ${result.width}x${result.height} at ${fps} fps, ${result.codec} with ${enc.encoder}${fallback}`,
    `  ${(result.wallMs / 1000).toFixed(2)} s: ${result.msPerFrame.toFixed(1)} ms per frame, ${result.framesPerSecond.toFixed(1)} fps, ${result.workers} worker${result.workers === 1 ? '' : 's'} (draw p50 ${result.frameMs.p50.toFixed(1)} ms, p95 ${result.frameMs.p95.toFixed(1)} ms)`,
    `  peak memory: ${mb(result.peakRssBytes)} node, ${mb(result.ffmpegConcurrentRssBytes)} ffmpeg; layer cache ${result.layerCache.hits} hits, ${result.layerCache.misses} misses`,
    '',
  ].join('\n');
}

async function renderCommand(args: readonly string[], io: Io): Promise<number> {
  const a = parseRenderArgs(args);
  const modulePath = resolve(io.cwd, a.module);
  if (!existsSync(modulePath)) {
    throw renderError('OMNI_RENDER_BAD_SOURCE', `Module ${a.module} does not exist.`);
  }
  let preset: Preset | undefined;
  if (a.preset !== undefined) preset = getPreset(a.preset);
  const params: Json =
    preset === undefined
      ? {}
      : { preset: preset.id, aspect: preset.aspect, width: preset.width, height: preset.height, fps: preset.fps };
  const source = moduleSource(modulePath, params, a.exportName);
  const ir = await loadComposition(source);
  const size: Pick<RenderOptions, 'width' | 'height' | 'fps'> = {};
  if (preset !== undefined) {
    if (!fitsPreset(ir.width, ir.height, preset)) {
      throw renderError(
        'OMNI_RENDER_BAD_PRESET',
        `The composition is ${ir.width}x${ir.height}, which does not fit preset ${preset.id} (${preset.width}x${preset.height}).`,
      );
    }
    size.width = preset.width;
    size.height = preset.height;
    size.fps = preset.fps;
  }
  const geometry = outputGeometry(ir, size);
  const range = a.frames === undefined ? undefined : parseFrameRange(a.frames, geometry.frameCount);
  let shown = -1;
  const result = await render(ir, {
    output: resolve(io.cwd, a.output),
    ...(a.codec === undefined ? {} : { codec: a.codec }),
    ...size,
    workers: a.workers,
    ...(range === undefined ? {} : { frames: [range.start, range.end - 1] as const }),
    ...(a.audio === undefined ? {} : { audio: { path: resolve(io.cwd, a.audio) } }),
    ...(a.crf === undefined && !a.lossless
      ? {}
      : { quality: { ...(a.crf === undefined ? {} : { crf: a.crf }), ...(a.lossless ? { lossless: true } : {}) } }),
    ...(a.background === undefined ? {} : { background: a.background }),
    ...(a.cache ? {} : { layerCache: false }),
    assets: { baseDir: dirname(modulePath) },
    source,
    hashes: a.hashes,
    onProgress: (done, total) => {
      if (!io.isTTY || a.json) return;
      const percent = Math.floor((done * 100) / total);
      if (percent === shown) return;
      shown = percent;
      io.stderr(`\rrendering ${done}/${total} (${percent}%)`);
      if (done === total) io.stderr('\n');
    },
  });
  if (a.json) io.stdout(`${JSON.stringify(result, null, 2)}\n`);
  else io.stdout(summary(result, io.cwd));
  return 0;
}

function presetsCommand(io: Io): number {
  for (const p of listPresets()) io.stdout(`${p.id.padEnd(14)} ${`${p.width}x${p.height}`.padEnd(10)} ${p.label}\n`);
  return 0;
}

/** Run the CLI. Returns the exit code: 0 on success, 1 on a render error, 2 on a usage error. */
export async function main(argv: readonly string[], io: Io): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case 'render':
        return await renderCommand(rest, io);
      case 'presets':
        return presetsCommand(io);
      case 'help':
      case '--help':
      case '-h':
        io.stdout(USAGE);
        return 0;
      default:
        io.stderr(command === undefined ? USAGE : `Unknown command "${command}".\n\n${USAGE}`);
        return 2;
    }
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`${error.message}\n\n${USAGE}`);
      return 2;
    }
    if (isOmniError(error)) {
      io.stderr(`error ${error.code}: ${error.message}\nhint: ${error.hint}\nsee ${error.docAnchor}\n`);
      return 1;
    }
    io.stderr(`${(error as Error)?.stack ?? String(error)}\n`);
    return 1;
  }
}
