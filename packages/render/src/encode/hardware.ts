/**
 * Encoder choice with hardware detection, a one-frame trial and fallback
 * (R4.2). A hardware encoder is used only when `ffmpeg -encoders` lists it and
 * encoding one frame at the real size and settings succeeds; otherwise the
 * next encoder in the codec's list is used and the reason is recorded.
 */
import type { Fps } from '@omni/core';
import { renderError } from '../errors.ts';
import { type CodecSpec, HARDWARE_ENCODERS, type Quality, videoArgs } from './codecs.ts';
import { type FfmpegInfo, ffmpegMessages, run } from './ffmpeg.ts';

export type Trial = { ok: boolean; reason?: string };

export type EncoderChoice = {
  codec: CodecSpec['id'];
  /** The ffmpeg encoder that will run, for example "libx264" or "h264_nvenc". */
  encoder: string;
  hardware: boolean;
  /** Set when a preferred encoder was passed over: which one and why. */
  fallback?: { from: string; reason: string };
  /** Every encoder considered, in order, with the outcome. */
  considered: { encoder: string; ok: boolean; reason?: string }[];
};

export type ChooseOptions = {
  width: number;
  height: number;
  fps: Fps;
  quality?: Quality;
  /** Replace the real trial (tests use this to simulate a failing GPU). */
  trial?: (encoder: string) => Promise<Trial>;
};

const trials = new Map<string, Promise<Trial>>();

/** Encode one black frame with `encoder` at the given size; cached per ffmpeg, encoder, size and quality. */
export function trialEncode(ffmpeg: FfmpegInfo, encoder: string, options: ChooseOptions): Promise<Trial> {
  const key = JSON.stringify([ffmpeg.path, encoder, options.width, options.height, options.quality ?? {}]);
  let found = trials.get(key);
  if (found === undefined) {
    found = (async (): Promise<Trial> => {
      const { width, height, fps } = options;
      const args = [
        '-hide_banner',
        '-nostats',
        '-loglevel',
        'level+error',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgba',
        '-s',
        `${width}x${height}`,
        '-framerate',
        `${fps.num}/${fps.den}`,
        '-i',
        'pipe:0',
        ...videoArgs(encoder, options.quality ?? {}, undefined),
        '-frames:v',
        '1',
        '-f',
        'null',
        '-',
      ];
      const result = await run(ffmpeg.path, args, new Uint8Array(width * height * 4));
      if (result.code === 0) return { ok: true };
      return { ok: false, reason: ffmpegMessages(result.stderr, 6) || `exit code ${result.code}` };
    })();
    trials.set(key, found);
  }
  return found;
}

/** The encoder list for a codec, adjusted for lossless output. */
function encodersFor(spec: CodecSpec, quality: Quality): readonly string[] {
  if (quality.lossless !== true) return spec.encoders;
  switch (spec.id) {
    case 'h264':
    case 'h264-nvenc':
      return ['libx264rgb'];
    case 'hevc':
    case 'hevc-nvenc':
      return ['libx265'];
    case 'vp9':
    case 'png':
      return spec.encoders;
    default:
      throw renderError('OMNI_RENDER_BAD_CODEC', `Codec ${spec.id} has no lossless mode; use h264, hevc, vp9 or png.`);
  }
}

/** Pick the encoder for a codec: hardware after a successful trial, else the software fallback. */
export async function chooseEncoder(
  ffmpeg: FfmpegInfo,
  spec: CodecSpec,
  options: ChooseOptions,
): Promise<EncoderChoice> {
  const considered: EncoderChoice['considered'] = [];
  for (const encoder of encodersFor(spec, options.quality ?? {})) {
    if (spec.id === 'gif') {
      considered.push({ encoder, ok: true });
      break;
    }
    if (!ffmpeg.encoders.has(encoder)) {
      considered.push({ encoder, ok: false, reason: `ffmpeg ${ffmpeg.version} does not list ${encoder} in -encoders` });
      continue;
    }
    if (HARDWARE_ENCODERS.has(encoder)) {
      const trial = await (options.trial ?? ((name: string) => trialEncode(ffmpeg, name, options)))(encoder);
      if (!trial.ok) {
        considered.push({ encoder, ok: false, reason: `one-frame trial failed: ${trial.reason ?? 'unknown error'}` });
        continue;
      }
    }
    considered.push({ encoder, ok: true });
    break;
  }
  const chosen = considered.find((c) => c.ok);
  if (chosen === undefined) {
    throw renderError(
      'OMNI_RENDER_ENCODER_UNAVAILABLE',
      `No working encoder for ${spec.id}: ${considered.map((c) => `${c.encoder} (${c.reason})`).join('; ')}.`,
      { details: { considered } },
    );
  }
  const skipped = considered.find((c) => !c.ok);
  return {
    codec: spec.id,
    encoder: chosen.encoder,
    hardware: HARDWARE_ENCODERS.has(chosen.encoder),
    ...(skipped === undefined ? {} : { fallback: { from: skipped.encoder, reason: skipped.reason ?? '' } }),
    considered,
  };
}
