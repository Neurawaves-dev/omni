/**
 * `omni render` and `omni presets`: the first commands (T2, with audio from
 * T6 and JSON scenes from T18), now on the command framework.
 */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import {
  type AudioGraph,
  isEmptyAudio,
  loudnessTarget,
  type NormalizeSpec,
  WAV_FORMATS,
  type WavFormat,
} from '@omni/audio';
import { mixToWav, type WavMixResult } from '@omni/audio/node';
import type { Composition, Json } from '@omni/core';
import {
  CODEC_IDS,
  type CodecId,
  codecForOutput,
  codecSpec,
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
import { type ChunkCacheReport, type ChunkPlan, planCachedRender, unsupportedReason } from './cache/render.ts';
import { CacheStore, cacheRoot } from './cache/store.ts';
import { COST_FLAGS, type CostFlags, previewCost } from './cost/gate.ts';
import { recordSpeed } from './cost/speed.ts';
import { estimateRenderRange } from './cost/steps.ts';
import { parseCommand } from './framework/flags.ts';
import { defineCommand, type FlagSpecs, type Io, UsageError } from './framework/types.ts';
import { formatSceneErrors, sceneForRender } from './scene-commands.ts';

export const RENDER_FLAGS = {
  output: {
    type: 'string',
    short: 'o',
    value: 'file',
    required: true,
    description: '.mp4 .mov .webm .gif .wav, or a directory or name-%05d.png for PNG frames.',
  },
  codec: {
    type: 'string',
    value: 'id',
    description: `One of ${CODEC_IDS.join(', ')}. Default: from the extension; *-nvenc fall back to software if NVENC fails.`,
  },
  workers: { type: 'int', min: 1, default: 1, description: 'Worker threads, each rendering one chunk.' },
  frames: { type: 'string', value: 'a-b', description: 'Inclusive frame range, for example 0-89. Default: all.' },
  preset: {
    type: 'string',
    value: 'id',
    description: 'Output format, for example 16:9-1080p30 or 9:16-1080p30 (see `omni presets`).',
  },
  audio: {
    type: 'string',
    value: 'file',
    description: "WAV to mux in instead of the composition's mix (cut to the video).",
  },
  'no-audio': { type: 'boolean', description: 'Render without sound, even when the composition has an audio graph.' },
  loudness: {
    type: 'string',
    value: 'x',
    description: 'Normalize the mix to LUFS (for example -14) or a platform (youtube, spotify, ebu-r128).',
  },
  'audio-format': {
    type: 'string',
    value: 'f',
    description: `Sample format of a .wav output: ${WAV_FORMATS.join(', ')} (default s24).`,
  },
  crf: {
    type: 'number',
    min: 0,
    description: 'Quality: CRF for x264, x265, SVT-AV1 and VP9, CQ for NVENC.',
  },
  lossless: { type: 'boolean', description: 'Lossless video (h264, hevc, vp9, png).' },
  background: {
    type: 'string',
    value: 'color',
    description: 'Color behind the frame, or "none" (default: black; none for vp9, prores, png).',
  },
  'no-cache': { type: 'boolean', description: 'Draw everything directly, without cached layers.' },
  export: { type: 'string', value: 'name', description: 'Use a named export instead of the default.' },
  hashes: { type: 'boolean', description: 'Print the SHA-256 of every frame (with --json).' },
  'disk-cache': {
    type: 'boolean',
    description:
      'Keep rendered 120-frame chunks in .omni/cache/chunks and reuse them, so an unchanged scene (or a new voice track) is not drawn again. The file is cut into chunks and joined, so its bytes differ from a render without it, and are the same on every run.',
  },
  ...COST_FLAGS,
} as const satisfies FlagSpecs;

export type RenderArgs = {
  module: string;
  output: string;
  codec?: CodecId;
  workers: number;
  frames?: string;
  preset?: string;
  audio?: string;
  /** False with --no-audio. */
  mixAudio: boolean;
  loudness?: NormalizeSpec;
  audioFormat?: WavFormat;
  crf?: number;
  lossless: boolean;
  background?: string | null;
  cache: boolean;
  exportName?: string;
  hashes: boolean;
  /** --disk-cache, when given. */
  diskCache?: boolean;
  /** --yes, --max-usd and --max-render-minutes, when given: the limits of the cost preview. */
  cost?: CostFlags;
  json: boolean;
};

/** Check what the flag table cannot, and shape the flags the way the render code reads them. */
function toRenderArgs(v: Record<string, unknown>, positionals: readonly string[], json: boolean): RenderArgs {
  const codec = v.codec as string | undefined;
  if (codec !== undefined && !(CODEC_IDS as readonly string[]).includes(codec)) {
    throw new UsageError(`Unknown codec "${codec}". Use one of: ${CODEC_IDS.join(', ')}.`, 'render');
  }
  const crf = v.crf as number | undefined;
  const background = typeof v.background === 'string' ? (v.background === 'none' ? null : v.background) : undefined;
  let loudness: NormalizeSpec | undefined;
  if (typeof v.loudness === 'string') {
    const n = Number(v.loudness);
    if (v.loudness.trim() !== '' && Number.isFinite(n)) {
      if (n < -60 || n > -5) throw new UsageError(`--loudness must be LUFS in [-60, -5], got ${v.loudness}.`, 'render');
      loudness = { target: n };
    } else {
      try {
        loudnessTarget(v.loudness);
      } catch (error) {
        throw new UsageError((error as Error).message, 'render');
      }
      loudness = { platform: v.loudness };
    }
  }
  const audioFormat = v['audio-format'] as string | undefined;
  if (audioFormat !== undefined && !(WAV_FORMATS as readonly string[]).includes(audioFormat)) {
    throw new UsageError(`--audio-format must be one of ${WAV_FORMATS.join(', ')}, got "${audioFormat}".`, 'render');
  }
  if (typeof v.audio === 'string' && v['no-audio'] === true)
    throw new UsageError('Give --audio or --no-audio, not both.', 'render');
  return {
    module: positionals[0] as string,
    output: v.output as string,
    ...(codec === undefined ? {} : { codec: codec as CodecId }),
    workers: v.workers as number,
    ...(typeof v.frames === 'string' ? { frames: v.frames } : {}),
    ...(typeof v.preset === 'string' ? { preset: v.preset } : {}),
    ...(typeof v.audio === 'string' ? { audio: v.audio } : {}),
    mixAudio: v['no-audio'] !== true,
    ...(loudness === undefined ? {} : { loudness }),
    ...(audioFormat === undefined ? {} : { audioFormat: audioFormat as WavFormat }),
    ...(crf === undefined ? {} : { crf }),
    lossless: v.lossless === true,
    ...(background === undefined ? {} : { background }),
    cache: v['no-cache'] !== true,
    ...(typeof v.export === 'string' ? { exportName: v.export } : {}),
    hashes: v.hashes === true,
    ...(v['disk-cache'] === true ? { diskCache: true } : {}),
    ...(v.yes === true || v['max-usd'] !== undefined || v['max-render-minutes'] !== undefined
      ? {
          cost: {
            yes: v.yes === true,
            ...(typeof v['max-usd'] === 'number' ? { 'max-usd': v['max-usd'] } : {}),
            ...(typeof v['max-render-minutes'] === 'number' ? { 'max-render-minutes': v['max-render-minutes'] } : {}),
          },
        }
      : {}),
    json,
  };
}

const mb = (bytes: number | null): string => (bytes === null ? 'n/a' : `${Math.round(bytes / (1024 * 1024))} MB`);

function chunkCacheLine(c: ChunkCacheReport | undefined): string {
  if (c === undefined) return '';
  return `  disk cache: ${c.hits} of ${c.chunks} chunks reused (${c.framesFromCache} frames), ${c.misses} drawn (${c.framesDrawn} frames)\n`;
}

/** What the CLI reports about the audio of a render. */
export type AudioReport = {
  /** "mixed" (the composition's graph), "file" (--audio) or "none". */
  source: 'mixed' | 'file' | 'none';
  /** Why there is no audio, when source is "none". */
  reason?: string;
  /** The WAV that was muxed, or the .wav output. */
  wav?: string;
  frames?: number;
  sampleRate?: number;
  channels?: number;
  mixMs?: number;
  /** Seconds of audio mixed per second of wall time. */
  realtime?: number;
  integrated?: number;
  truePeak?: number;
  range?: number;
  normalization?: WavMixResult['normalization'];
  warnings?: string[];
};

function audioLine(audio: AudioReport): string {
  if (audio.source === 'none') return `  audio: none${audio.reason === undefined ? '' : ` (${audio.reason})`}`;
  if (audio.source === 'file') return `  audio: ${audio.wav}`;
  const lufs =
    audio.integrated === undefined || !Number.isFinite(audio.integrated)
      ? 'silent'
      : `${audio.integrated.toFixed(1)} LUFS`;
  const tp =
    audio.truePeak === undefined || !Number.isFinite(audio.truePeak) ? '' : `, ${audio.truePeak.toFixed(1)} dBTP`;
  const speed =
    audio.realtime === undefined
      ? ''
      : `, mixed in ${((audio.mixMs ?? 0) / 1000).toFixed(2)} s (${audio.realtime.toFixed(0)}x realtime)`;
  return `  audio: ${(audio.sampleRate ?? 48_000) / 1000} kHz stereo mix, ${lufs}${tp}${speed}`;
}

/** A short human summary of a render. */
export function summary(result: RenderResult, cwd: string, audio?: AudioReport): string {
  const where = result.output.startsWith(`${cwd}/`) ? result.output.slice(cwd.length + 1) : result.output;
  const enc = result.encoder;
  const fallback = enc.fallback === undefined ? '' : ` (fell back from ${enc.fallback.from}: ${enc.fallback.reason})`;
  const fps = result.fps.den === 1 ? `${result.fps.num}` : `${result.fps.num}/${result.fps.den}`;
  return [
    `Rendered ${where}`,
    `  ${result.frames} frames, ${result.width}x${result.height} at ${fps} fps, ${result.codec} with ${enc.encoder}${fallback}`,
    `  ${(result.wallMs / 1000).toFixed(2)} s: ${result.msPerFrame.toFixed(1)} ms per frame, ${result.framesPerSecond.toFixed(1)} fps, ${result.workers} worker${result.workers === 1 ? '' : 's'} (draw p50 ${result.frameMs.p50.toFixed(1)} ms, p95 ${result.frameMs.p95.toFixed(1)} ms)`,
    `  peak memory: ${mb(result.peakRssBytes)} node, ${mb(result.ffmpegConcurrentRssBytes)} ffmpeg; layer cache ${result.layerCache.hits} hits, ${result.layerCache.misses} misses`,
    ...(audio === undefined ? [] : [audioLine(audio)]),
    '',
  ].join('\n');
}

function mixReport(mix: WavMixResult): AudioReport {
  return {
    source: 'mixed',
    wav: mix.output,
    frames: mix.frames,
    sampleRate: mix.sampleRate,
    channels: mix.audio.channels.length,
    mixMs: mix.mixMs,
    realtime: mix.realtime,
    ...(mix.loudness === null
      ? {}
      : { integrated: mix.loudness.integrated, truePeak: mix.loudness.truePeak, range: mix.loudness.range }),
    normalization: mix.normalization,
    warnings: mix.warnings,
  };
}

/** The composition with its master normalization replaced (for --loudness). */
function withLoudness(ir: Composition, loudness: NormalizeSpec | undefined): Composition {
  if (loudness === undefined || isEmptyAudio(ir.audio)) return ir;
  const graph = ir.audio as unknown as AudioGraph;
  return { ...ir, audio: { ...graph, master: { ...(graph.master ?? {}), normalize: loudness } } as never };
}

async function renderRun(a: RenderArgs, io: Io): Promise<number> {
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
  let source = moduleSource(modulePath, params, a.exportName);
  let loaded: Composition;
  if (extname(modulePath).toLowerCase() === '.json') {
    // A JSON scene: compiled here, and by each render worker through the scene module.
    const scene = await sceneForRender(modulePath);
    if (!scene.ok) {
      io.stderr(formatSceneErrors(scene.errors));
      return 1;
    }
    loaded = scene.ir;
    source = scene.source;
  } else loaded = await loadComposition(source);
  const ir = withLoudness(loaded, a.loudness);
  const output = resolve(io.cwd, a.output);
  const baseDir = dirname(modulePath);
  if (extname(output).toLowerCase() === '.wav') {
    // Audio only: mix the graph to the WAV and stop.
    const mix = await mixToWav(ir, output, { baseDir, format: a.audioFormat ?? 's24' });
    const audio = mixReport(mix);
    if (a.json) io.stdout(`${JSON.stringify({ output, audio }, null, 2)}\n`);
    else
      io.stdout(
        `Mixed ${output.startsWith(`${io.cwd}/`) ? output.slice(io.cwd.length + 1) : output}\n${audioLine(audio)}\n`,
      );
    return 0;
  }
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
  const frames = range === undefined ? geometry.frameCount : range.end - range.start;
  const options: RenderOptions = {
    output,
    ...(a.codec === undefined ? {} : { codec: a.codec }),
    ...size,
    workers: a.workers,
    ...(range === undefined ? {} : { frames: [range.start, range.end - 1] as const }),
    ...(a.crf === undefined && !a.lossless
      ? {}
      : { quality: { ...(a.crf === undefined ? {} : { crf: a.crf }), ...(a.lossless ? { lossless: true } : {}) } }),
    ...(a.background === undefined ? {} : { background: a.background }),
    ...(a.cache ? {} : { layerCache: false }),
    assets: { baseDir },
    source,
    hashes: a.hashes,
  };
  let plan: ChunkPlan | undefined;
  if (a.diskCache === true) {
    const reason = unsupportedReason(options);
    if (reason === undefined) {
      plan = await planCachedRender(ir, options, {
        store: new CacheStore(cacheRoot(io.cwd)),
        baseDir,
        sceneFile: modulePath,
      });
    } else if (!a.json) io.stderr(`disk cache: not used (${reason})\n`);
  }
  const estimate = previewCost(
    io,
    a.json,
    estimateRenderRange(io.cwd, plan?.missingFrames ?? frames, geometry, a.workers),
    a.cost ?? { yes: false },
  );
  const carriesAudio = codecSpec(a.codec ?? codecForOutput(output)).audio !== null;
  await mkdir(dirname(output), { recursive: true });
  let audio: AudioReport;
  let audioPath: string | undefined;
  let scratch: string | undefined;
  if (a.audio !== undefined) {
    audioPath = resolve(io.cwd, a.audio);
    audio = { source: 'file', wav: audioPath };
  } else if (!a.mixAudio) {
    audio = { source: 'none', reason: '--no-audio' };
  } else if (isEmptyAudio(ir.audio)) {
    audio = { source: 'none', reason: 'the composition has no audio graph' };
  } else if (!carriesAudio) {
    audio = { source: 'none', reason: `${a.codec ?? codecForOutput(output)} output has no audio` };
  } else {
    // Mix to a float WAV next to the output, mux it, then remove it.
    scratch = await mkdtemp(join(dirname(output), '.omni-audio-'));
    audioPath = join(scratch, 'mix.wav');
    audio = mixReport(await mixToWav(ir, audioPath, { baseDir, format: 'f32' }));
    delete audio.wav;
  }
  try {
    let shown = -1;
    const onProgress = (done: number, total: number): void => {
      if (!io.isTTY || a.json) return;
      const percent = Math.floor((done * 100) / total);
      if (percent === shown) return;
      shown = percent;
      io.stderr(`\rrendering ${done}/${total} (${percent}%)`);
      if (done === total) io.stderr('\n');
    };
    const withAudio = audioPath === undefined ? undefined : { path: audioPath };
    const result: RenderResult & { chunkCache?: ChunkCacheReport } =
      plan === undefined
        ? await render(ir, { ...options, ...(withAudio === undefined ? {} : { audio: withAudio }), onProgress })
        : await plan.run({ ...(withAudio === undefined ? {} : { audio: withAudio }), onProgress });
    // A render that reused chunks is not a measurement of drawing speed.
    if (result.chunkCache === undefined || result.chunkCache.hits === 0) await recordSpeed(io.cwd, result);
    if (a.json) io.stdout(`${JSON.stringify({ ...result, audio, estimate }, null, 2)}\n`);
    else io.stdout(summary(result, io.cwd, audio) + chunkCacheLine(result.chunkCache));
    return 0;
  } finally {
    if (scratch !== undefined) await rm(scratch, { recursive: true, force: true });
  }
}

export const renderCommand = defineCommand({
  name: 'render',
  summary: 'Render a composition to MP4, MOV, WebM, GIF, WAV or PNG frames.',
  usage: 'omni render <module.ts|scene.json> -o <file> [options]',
  details:
    'The module default-exports a composition, or a function that returns one (it receives { preset, aspect, width, height, fps } when --preset is given).\nA composition with an audio graph (Composition.audio) is mixed and muxed in; an output ending in .wav renders the mix alone.',
  args: [{ name: 'module.ts|scene.json', description: 'A scene module or a JSON scene.' }],
  arityMessage: 'Give exactly one module or scene, for example: omni render scene.ts -o out.mp4',
  flags: RENDER_FLAGS,
  examples: [
    'omni render scene.ts -o out/scene.mp4',
    'omni render scene.ts -o out/vertical.mp4 --preset 9:16-1080p30 --workers 2',
    'omni render scene.json -o out/frames/ --frames 120-150',
  ],
  run: (call) => renderRun(toRenderArgs(call.flags, call.args, call.json), call.io),
});

/** Parse `omni render` arguments. Throws a UsageError with a message. */
export function parseRenderArgs(args: readonly string[]): RenderArgs {
  const parsed = parseCommand(renderCommand, args);
  return toRenderArgs(parsed.flags, parsed.args, parsed.json);
}

export const presetsCommand = defineCommand({
  name: 'presets',
  summary: 'List the output formats (--preset ids) with their size and use.',
  usage: 'omni presets [--json]',
  args: [],
  flags: {},
  run: ({ print }) => {
    const presets = listPresets();
    print(
      presets,
      presets.map((p) => `${p.id.padEnd(14)} ${`${p.width}x${p.height}`.padEnd(10)} ${p.label}\n`).join(''),
    );
    return 0;
  },
});
