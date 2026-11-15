/**
 * The ffmpeg encoder: raw RGBA frames go to ffmpeg's stdin
 * (`-f rawvideo -pix_fmt rgba`), with an optional WAV muxed in. Frames are
 * copied into a small pool of buffers so drawing the next frame overlaps
 * with ffmpeg reading the last one, and memory stays bounded.
 */
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import type { Fps } from '@omni/core';
import { renderError } from '../errors.ts';
import {
  audioCodecArgs,
  type CodecId,
  type CodecSpec,
  codecSpec,
  containerArgs,
  type Quality,
  videoArgs,
} from './codecs.ts';
import { type FfmpegInfo, ffmpegMessages, findFfmpeg, parseMaxRss } from './ffmpeg.ts';
import { paletteGif } from './gif.ts';
import { chooseEncoder, type EncoderChoice } from './hardware.ts';

export type AudioInput = {
  /** A WAV file (any file ffmpeg can read works). */
  path: string;
  /** Seconds into the audio file where the video starts. Default 0. */
  offset?: number;
};

export type EncodeOptions = {
  /** Output file, or for PNG sequences a directory, a `name-%05d.png` pattern or a `name.png` base. */
  output: string;
  width: number;
  height: number;
  fps: Fps;
  codec: CodecId;
  quality?: Quality;
  /** An encoder already chosen (parallel renders choose once). Default: chosen here. */
  choice?: EncoderChoice;
  audio?: AudioInput;
  /** Video duration in seconds; the audio is cut to it. Required with `audio`. */
  duration?: number;
  /** A closed-GOP chunk to be joined later: no audio, no faststart, and GIF stays an FFV1 intermediate. */
  chunk?: boolean;
  /** First file number of a PNG sequence. Default 0. */
  startNumber?: number;
  /** Encoder threads. Default: ffmpeg's choice. */
  threads?: number;
  ffmpeg?: FfmpegInfo;
  /** Where intermediates go (GIF). Default: a hidden directory next to the output. */
  workDir?: string;
};

export type EncodeResult = {
  output: string;
  codec: CodecId;
  encoder: string;
  hardware: boolean;
  fallback?: { from: string; reason: string };
  frames: number;
  /** Peak resident memory of the ffmpeg processes this encode ran, the largest one, in bytes. */
  ffmpegPeakRssBytes: number | null;
  /** The ffmpeg arguments of the main pass. */
  args: string[];
};

const POOL = 3;
const STDERR_CAP = 256 * 1024;

/** The ffmpeg output path for a PNG sequence. */
export function pngPattern(output: string): string {
  if (/%0?\d*d/.test(output)) return output;
  if (output.endsWith('/') || extname(output) === '') return join(output, 'frame-%05d.png');
  return output.replace(/\.png$/i, '-%05d.png');
}

function audioArgs(
  spec: CodecSpec,
  ffmpeg: FfmpegInfo,
  audio: AudioInput,
  duration: number,
  output: string,
): { input: string[]; output: string[] } {
  const codec = audioCodecArgs(spec, output, ffmpeg.encoders);
  if (codec === null) {
    throw renderError('OMNI_RENDER_AUDIO', `${spec.id} output cannot carry audio.`, { details: { codec: spec.id } });
  }
  const offset = audio.offset ?? 0;
  return {
    input: [...(offset > 0 ? ['-ss', String(offset)] : []), '-t', String(duration), '-i', resolve(audio.path)],
    output: ['-map', '0:v:0', '-map', '1:a:0', ...codec],
  };
}

export class PipeEncoder {
  readonly options: EncodeOptions;
  readonly choice: EncoderChoice;
  readonly args: readonly string[];
  readonly #ffmpeg: FfmpegInfo;
  readonly #spec: CodecSpec;
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #frameBytes: number;
  readonly #free: Buffer[] = [];
  readonly #waiting: (() => void)[] = [];
  readonly #exit: Promise<{ code: number | null }>;
  readonly #intermediate: string | null;
  #stderr = '';
  #frames = 0;
  #error: Error | undefined;
  #exited = false;
  #finished = false;

  constructor(options: EncodeOptions, ffmpeg: FfmpegInfo, choice: EncoderChoice, intermediate: string | null) {
    this.options = options;
    this.choice = choice;
    this.#ffmpeg = ffmpeg;
    this.#spec = codecSpec(options.codec);
    this.#intermediate = intermediate;
    this.#frameBytes = options.width * options.height * 4;
    for (let i = 0; i < POOL; i++) this.#free.push(Buffer.allocUnsafe(this.#frameBytes));
    this.args = this.#buildArgs();
    this.#child = spawn(ffmpeg.path, this.args, { stdio: ['pipe', 'pipe', 'pipe'] });
    this.#child.stdout.resume();
    this.#child.stderr.on('data', (chunk: Buffer) => {
      this.#stderr += chunk.toString('utf8');
      if (this.#stderr.length > STDERR_CAP) this.#stderr = this.#stderr.slice(-STDERR_CAP);
    });
    this.#child.stdin.on('error', (error) => {
      this.#error ??= error;
      this.#wakeAll();
    });
    this.#exit = new Promise((resolveExit) => {
      this.#child.on('error', (cause) => {
        this.#error ??= renderError('OMNI_RENDER_FFMPEG_MISSING', `Could not run ${ffmpeg.path}: ${cause.message}`, {
          cause,
        });
        this.#exited = true;
        this.#wakeAll();
        resolveExit({ code: null });
      });
      this.#child.on('close', (code) => {
        this.#exited = true;
        this.#wakeAll();
        resolveExit({ code });
      });
    });
  }

  #buildArgs(): string[] {
    const o = this.options;
    const spec = this.#spec;
    const head = ['-hide_banner', '-nostats', '-loglevel', 'level+info', '-benchmark', '-y'];
    const input = [
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      `${o.width}x${o.height}`,
      '-framerate',
      `${o.fps.num}/${o.fps.den}`,
      '-i',
      'pipe:0',
    ];
    if (this.#intermediate !== null) {
      return [...head, ...input, ...videoArgs('ffv1', {}, o.threads), this.#intermediate];
    }
    let audio = { input: [] as string[], output: [] as string[] };
    if (o.audio !== undefined && o.chunk !== true) {
      if (o.duration === undefined) {
        throw renderError('OMNI_RENDER_AUDIO', 'Muxing audio needs the video duration (options.duration).');
      }
      audio = audioArgs(spec, this.#ffmpeg, o.audio, o.duration, o.output);
    }
    const video = videoArgs(this.choice.encoder, o.quality ?? {}, o.threads);
    if (spec.container === 'png') {
      return [
        ...head,
        ...input,
        ...video,
        '-f',
        'image2',
        '-start_number',
        String(o.startNumber ?? 0),
        pngPattern(o.output),
      ];
    }
    return [
      ...head,
      ...input,
      ...audio.input,
      ...audio.output,
      ...video,
      ...containerArgs(o.output, o.chunk === true),
      o.output,
    ];
  }

  #wakeAll(): void {
    for (const wake of this.#waiting.splice(0)) wake();
  }

  #failure(): Error {
    const message = ffmpegMessages(this.#stderr);
    return renderError(
      'OMNI_RENDER_ENCODE_FAILED',
      `ffmpeg (${this.choice.encoder}) failed: ${message || this.#error?.message || 'exited early'}`,
      {
        details: { stderr: message, args: this.args },
        ...(this.#error === undefined ? {} : { cause: this.#error }),
      },
    );
  }

  /** Queue one frame of RGBA bytes (width * height * 4). Resolves once it is copied, not when ffmpeg has it. */
  async write(rgba: Uint8Array): Promise<void> {
    if (this.#finished) throw renderError('OMNI_RENDER_BAD_OPTIONS', 'write() after finish().');
    if (rgba.length !== this.#frameBytes) {
      throw renderError('OMNI_RENDER_BAD_OPTIONS', `A frame must have ${this.#frameBytes} bytes, got ${rgba.length}.`);
    }
    while (this.#free.length === 0 && this.#error === undefined && !this.#exited) {
      await new Promise<void>((wake) => this.#waiting.push(wake));
    }
    if (this.#error !== undefined || this.#exited) {
      await this.#exit;
      throw this.#failure();
    }
    const buffer = this.#free.pop() as Buffer;
    buffer.set(rgba);
    this.#frames++;
    this.#child.stdin.write(buffer, (error) => {
      if (error) this.#error ??= error;
      this.#free.push(buffer);
      this.#waiting.shift()?.();
    });
  }

  /** Close the input, wait for ffmpeg, run any second pass (GIF), and report. */
  async finish(): Promise<EncodeResult> {
    if (this.#finished) throw renderError('OMNI_RENDER_BAD_OPTIONS', 'finish() called twice.');
    this.#finished = true;
    this.#child.stdin.end();
    const { code } = await this.#exit;
    if (code !== 0 || this.#error !== undefined) throw this.#failure();
    let peak = parseMaxRss(this.#stderr);
    const o = this.options;
    if (this.#intermediate !== null && o.chunk !== true) {
      const gifPeak = await paletteGif(this.#ffmpeg, ['-i', this.#intermediate], o.output);
      peak = Math.max(peak ?? 0, gifPeak ?? 0) || null;
      if (o.workDir === undefined) await rm(dirname(this.#intermediate), { recursive: true, force: true });
    }
    return {
      output: o.output,
      codec: o.codec,
      encoder: this.choice.encoder,
      hardware: this.choice.hardware,
      ...(this.choice.fallback === undefined ? {} : { fallback: this.choice.fallback }),
      frames: this.#frames,
      ffmpegPeakRssBytes: peak,
      args: [...this.args],
    };
  }

  /** Stop ffmpeg without waiting for output. */
  abort(): void {
    this.#finished = true;
    if (!this.#exited) this.#child.kill('SIGKILL');
  }

  get frames(): number {
    return this.#frames;
  }
}

/** Start an encode: find ffmpeg, choose the encoder (hardware after a trial), spawn ffmpeg. */
export async function openEncoder(options: EncodeOptions): Promise<PipeEncoder> {
  const ffmpeg = options.ffmpeg ?? (await findFfmpeg());
  const spec = codecSpec(options.codec);
  const choice =
    options.choice ??
    (await chooseEncoder(ffmpeg, spec, {
      width: options.width,
      height: options.height,
      fps: options.fps,
      ...(options.quality === undefined ? {} : { quality: options.quality }),
    }));
  if (spec.container === 'png') {
    await mkdir(dirname(pngPattern(resolve(options.output))), { recursive: true });
  } else {
    await mkdir(dirname(resolve(options.output)), { recursive: true });
  }
  let intermediate: string | null = null;
  if (spec.id === 'gif') {
    if (options.chunk === true) {
      intermediate = options.output;
    } else {
      const dir = options.workDir ?? (await mkdtemp(join(dirname(resolve(options.output)), '.omni-gif-')));
      intermediate = join(dir, 'frames.mkv');
    }
  }
  return new PipeEncoder(options, ffmpeg, choice, intermediate);
}
