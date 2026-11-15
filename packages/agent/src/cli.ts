/**
 * The omni CLI. T2 shipped `omni render` and `omni presets`; T6 mixes the
 * composition's audio graph into renders (and renders .wav files on their
 * own); T7 added `omni voice` and `omni captions` (speech-commands.ts). The
 * rest of the agent surface (init, check, MCP server, docs index) arrives
 * with T19.
 */
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  type AudioGraph,
  isEmptyAudio,
  loudnessTarget,
  type NormalizeSpec,
  WAV_FORMATS,
  type WavFormat,
} from '@omni/audio';
import { mixToWav, type WavMixResult } from '@omni/audio/node';
import { type Composition, isOmniError, type Json } from '@omni/core';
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
import { formatSceneErrors, SCENE_USAGE, sceneCommand, sceneForRender } from './scene-commands.ts';
import { captionsCommand, SPEECH_USAGE, SpeechUsageError, voiceCommand } from './speech-commands.ts';

export type Io = {
  stdout(text: string): void;
  stderr(text: string): void;
  cwd: string;
  isTTY: boolean;
};

export const USAGE = `Usage:
  omni render <module.ts|scene.json> -o <file> [options]
  omni scene check <scene.json> [--json]
  omni voice <script.txt> -o <file.wav> [voice options]
  omni captions <script.txt|narration.json> -o <file.srt|.vtt|.ass>
  omni presets

The module default-exports a composition, or a function that returns one
(it receives { preset, width, height, fps } when --preset is given).
A composition with an audio graph (Composition.audio) is mixed and muxed in;
an output ending in .wav renders the mix alone.

Render options:
  -o, --output <file>    .mp4 .mov .webm .gif .wav, or a directory or name-%05d.png for PNG frames
      --codec <id>       ${CODEC_IDS.join(', ')}
                         (default: from the extension; *-nvenc fall back to software if NVENC fails)
      --workers <n>      worker threads, each rendering one chunk (default 1)
      --frames <a-b>     inclusive frame range, for example 0-89 (default: all)
      --preset <id>      output format, for example 16:9-1080p30 or 9:16-1080p30 (see omni presets)
      --audio <file>     WAV to mux in instead of the composition's mix (cut to the video)
      --no-audio         render without sound, even when the composition has an audio graph
      --loudness <x>     normalize the mix to LUFS (for example -14) or a platform (youtube, spotify, ebu-r128)
      --audio-format <f> sample format of a .wav output: ${WAV_FORMATS.join(', ')} (default s24)
      --crf <n>          quality: CRF for x264, x265, SVT-AV1 and VP9, CQ for NVENC
      --lossless         lossless video (h264, hevc, vp9, png)
      --background <c>   color behind the frame, or "none" (default: black; none for vp9, prores, png)
      --no-cache         draw everything directly, without cached layers
      --export <name>    use a named export instead of the default
      --hashes           print the SHA-256 of every frame (with --json)
      --json             print the result as JSON

${SCENE_USAGE}

${SPEECH_USAGE}`;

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
  // A negative LUFS value looks like an option to parseArgs; attach it to its flag.
  const joined: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    const next = args[i + 1];
    if (arg === '--loudness' && next !== undefined && /^-\d/.test(next)) {
      joined.push(`--loudness=${next}`);
      i++;
    } else joined.push(arg);
  }
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: joined,
      allowPositionals: true,
      strict: true,
      options: {
        output: { type: 'string', short: 'o' },
        codec: { type: 'string' },
        workers: { type: 'string' },
        frames: { type: 'string' },
        preset: { type: 'string' },
        audio: { type: 'string' },
        'no-audio': { type: 'boolean' },
        loudness: { type: 'string' },
        'audio-format': { type: 'string' },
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
    throw new UsageError('Give exactly one module or scene, for example: omni render scene.ts -o out.mp4');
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
  let loudness: NormalizeSpec | undefined;
  if (typeof v.loudness === 'string') {
    const n = Number(v.loudness);
    if (v.loudness.trim() !== '' && Number.isFinite(n)) {
      if (n < -60 || n > -5) throw new UsageError(`--loudness must be LUFS in [-60, -5], got ${v.loudness}.`);
      loudness = { target: n };
    } else {
      try {
        loudnessTarget(v.loudness);
      } catch (error) {
        throw new UsageError((error as Error).message);
      }
      loudness = { platform: v.loudness };
    }
  }
  const audioFormat = v['audio-format'] as string | undefined;
  if (audioFormat !== undefined && !(WAV_FORMATS as readonly string[]).includes(audioFormat)) {
    throw new UsageError(`--audio-format must be one of ${WAV_FORMATS.join(', ')}, got "${audioFormat}".`);
  }
  if (typeof v.audio === 'string' && v['no-audio'] === true)
    throw new UsageError('Give --audio or --no-audio, not both.');
  return {
    module: positionals[0] as string,
    output: v.output,
    ...(codec === undefined ? {} : { codec: codec as CodecId }),
    workers: positiveInt(v.workers as string | undefined, 'workers', 1),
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
    json: v.json === true,
  };
}

const mb = (bytes: number | null): string => (bytes === null ? 'n/a' : `${Math.round(bytes / (1024 * 1024))} MB`);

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
  const carriesAudio = codecSpec(a.codec ?? codecForOutput(output)).audio !== null;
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
    const result = await render(ir, {
      output,
      ...(a.codec === undefined ? {} : { codec: a.codec }),
      ...size,
      workers: a.workers,
      ...(range === undefined ? {} : { frames: [range.start, range.end - 1] as const }),
      ...(audioPath === undefined ? {} : { audio: { path: audioPath } }),
      ...(a.crf === undefined && !a.lossless
        ? {}
        : { quality: { ...(a.crf === undefined ? {} : { crf: a.crf }), ...(a.lossless ? { lossless: true } : {}) } }),
      ...(a.background === undefined ? {} : { background: a.background }),
      ...(a.cache ? {} : { layerCache: false }),
      assets: { baseDir },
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
    if (a.json) io.stdout(`${JSON.stringify({ ...result, audio }, null, 2)}\n`);
    else io.stdout(summary(result, io.cwd, audio));
    return 0;
  } finally {
    if (scratch !== undefined) await rm(scratch, { recursive: true, force: true });
  }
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
      case 'voice':
        return await voiceCommand(rest, io);
      case 'captions':
        return await captionsCommand(rest, io);
      case 'scene':
        return await sceneCommand(rest, io);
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
    if (error instanceof UsageError || error instanceof SpeechUsageError) {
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
