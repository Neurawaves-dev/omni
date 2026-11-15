/**
 * MP4 export in the browser: frames from a BrowserRenderer go to WebCodecs'
 * VideoEncoder through Mediabunny (MPL-2.0, used unmodified), which also
 * muxes the MP4. Optional audio (planar float at 48 kHz, for example a mix
 * from @omni/audio) is encoded with AudioEncoder into the same file.
 * Frames are converted to BT.709 limited-range I420 here, as the Node
 * encoder does (render.md, Encoding), so colors do not depend on how the
 * browser would convert RGB.
 */
import { renderError } from '../errors.ts';
import type { BrowserRenderer } from './renderer.ts';
import { rgbaToI420 } from './yuv.ts';

export type ExportVideoCodec = 'avc' | 'hevc' | 'vp9' | 'av1';
export type ExportAudioCodec = 'aac' | 'opus';

export type ExportAudio = {
  sampleRate: number;
  /** Planar channels (mono or stereo), each the same length. */
  channels: readonly Float32Array[];
};

export type ExportOptions = {
  /** Video codecs to try in order; the first the browser can encode at this size wins. Default avc, vp9, av1. */
  codecs?: readonly ExportVideoCodec[];
  /** Bits per second. Default: about 0.1 bit per pixel per frame (16.6 Mb/s at 1080p30). */
  bitrate?: number;
  /** Seconds between key frames. Default 2. */
  keyFrameInterval?: number;
  /** Frames [start, end) to export. Default: all. */
  range?: { start: number; end: number };
  audio?: ExportAudio;
  /** Audio codecs to try in order. Default aac, then opus. */
  audioCodecs?: readonly ExportAudioCodec[];
  /** Audio bits per second. Default 192000. */
  audioBitrate?: number;
  hardwareAcceleration?: 'no-preference' | 'prefer-hardware' | 'prefer-software';
  /** Called after each frame is handed to the encoder. */
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
};

export type ExportResult = {
  bytes: Uint8Array;
  mimeType: string;
  codec: ExportVideoCodec;
  /** The codec string the encoder was configured with, for example "avc1.640028". */
  codecString: string | null;
  audioCodec: ExportAudioCodec | null;
  frames: number;
  width: number;
  height: number;
  fps: { num: number; den: number };
  /** Wall time of drawing, converting, encoding and muxing. */
  wallMs: number;
  msPerFrame: number;
};

/** Export frames of a renderer as an MP4 file in memory. */
export async function exportVideo(renderer: BrowserRenderer, options: ExportOptions = {}): Promise<ExportResult> {
  if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function') {
    throw renderError('OMNI_RENDER_EXPORT', 'This browser has no WebCodecs VideoEncoder.', {
      hint: 'Use a Chromium-based browser, or a recent Safari or Firefox, in a secure context (https or localhost).',
    });
  }
  const mb = await import('mediabunny');
  const { width, height, fps } = renderer;
  if (width % 2 !== 0 || height % 2 !== 0) {
    throw renderError('OMNI_RENDER_EXPORT', `MP4 export needs an even width and height, got ${width}x${height}.`, {
      hint: 'Render at an even size (the presets all are).',
    });
  }
  const start = options.range?.start ?? 0;
  const end = options.range?.end ?? renderer.frameCount;
  if (!(Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end <= renderer.frameCount && start < end)) {
    throw renderError('OMNI_RENDER_BAD_RANGE', `Export range ${start}-${end} is outside 0-${renderer.frameCount}.`);
  }
  const rate = fps.num / fps.den;
  const bitrate = options.bitrate ?? Math.round(0.1 * width * height * rate);
  let codec: ExportVideoCodec | undefined;
  for (const c of options.codecs ?? ['avc', 'vp9', 'av1']) {
    if (await mb.canEncodeVideo(c, { width, height, bitrate })) {
      codec = c;
      break;
    }
  }
  if (codec === undefined) {
    throw renderError(
      'OMNI_RENDER_EXPORT',
      `This browser cannot encode ${width}x${height} video in any of the codecs.`,
      {
        details: { codecs: options.codecs ?? ['avc', 'vp9', 'av1'] },
      },
    );
  }
  let audioCodec: ExportAudioCodec | null = null;
  const audio = options.audio;
  if (audio !== undefined) {
    const channels = audio.channels.length;
    for (const c of options.audioCodecs ?? ['aac', 'opus']) {
      if (await mb.canEncodeAudio(c, { numberOfChannels: channels, sampleRate: audio.sampleRate })) {
        audioCodec = c;
        break;
      }
    }
    if (audioCodec === null) {
      throw renderError('OMNI_RENDER_EXPORT', 'This browser cannot encode the audio in any of the codecs.', {
        details: { codecs: options.audioCodecs ?? ['aac', 'opus'] },
      });
    }
  }
  // Measurement only: export timing never reaches frame code.
  const started = performance.now();
  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  let codecString: string | null = null;
  const video = new mb.VideoSampleSource({
    codec,
    bitrate,
    keyFrameInterval: options.keyFrameInterval ?? 2,
    latencyMode: 'quality',
    hardwareAcceleration: options.hardwareAcceleration ?? 'no-preference',
    onEncoderConfig: (config) => {
      codecString = config.codec;
    },
  });
  output.addVideoTrack(video, { frameRate: rate });
  const audioSource =
    audioCodec === null
      ? null
      : new mb.AudioSampleSource({ codec: audioCodec, bitrate: options.audioBitrate ?? 192_000 });
  if (audioSource !== null) output.addAudioTrack(audioSource);
  await output.start();
  const i420 = new Uint8Array((width * height * 3) / 2);
  const total = end - start;
  try {
    for (let f = start; f < end; f++) {
      if (options.signal?.aborted === true) throw renderError('OMNI_RENDER_EXPORT', 'The export was aborted.');
      const rgba = renderer.render(f);
      rgbaToI420(rgba, width, height, i420);
      // Time of frame f from the output start, in seconds (VideoSample rounds to whole microseconds).
      const timestamp = ((f - start) * fps.den) / fps.num;
      const sample = new mb.VideoSample(i420, {
        format: 'I420',
        codedWidth: width,
        codedHeight: height,
        timestamp,
        duration: fps.den / fps.num,
        colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false },
      });
      try {
        await video.add(sample, f === start ? { keyFrame: true } : undefined);
      } finally {
        sample.close();
      }
      options.onProgress?.(f - start + 1, total);
    }
    video.close();
    if (audioSource !== null && audio !== undefined) {
      await addAudio(mb, audioSource, audio, (start * fps.den) / fps.num, (total * fps.den) / fps.num);
      audioSource.close();
    }
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => undefined);
    if ((error as { code?: string }).code?.startsWith('OMNI_') === true) throw error;
    throw renderError('OMNI_RENDER_EXPORT', `Encoding failed: ${(error as Error)?.message ?? String(error)}`, {
      cause: error,
    });
  }
  const buffer = target.buffer;
  if (buffer === null) throw renderError('OMNI_RENDER_EXPORT', 'The MP4 muxer produced no bytes.');
  const wallMs = performance.now() - started;
  return {
    bytes: new Uint8Array(buffer),
    mimeType: 'video/mp4',
    codec,
    codecString,
    audioCodec,
    frames: total,
    width,
    height,
    fps: { num: fps.num, den: fps.den },
    wallMs,
    msPerFrame: wallMs / total,
  };
}

/** Feed `duration` seconds of audio from `offset` seconds, in one-second samples. */
async function addAudio(
  mb: typeof import('mediabunny'),
  source: InstanceType<typeof import('mediabunny').AudioSampleSource>,
  audio: ExportAudio,
  offset: number,
  duration: number,
): Promise<void> {
  const rate = audio.sampleRate;
  const channels = audio.channels.length;
  const from = Math.round(offset * rate);
  const frames = Math.round(duration * rate);
  const chunk = rate;
  for (let at = 0; at < frames; at += chunk) {
    const n = Math.min(chunk, frames - at);
    const data = new Float32Array(n * channels);
    for (let c = 0; c < channels; c++) {
      const ch = audio.channels[c] as Float32Array;
      const part = ch.subarray(Math.min(ch.length, from + at), Math.min(ch.length, from + at + n));
      data.set(part, c * n);
    }
    const sample = new mb.AudioSample({
      data,
      format: 'f32-planar',
      numberOfChannels: channels,
      sampleRate: rate,
      timestamp: at / rate,
    });
    try {
      await source.add(sample);
    } finally {
      sample.close();
    }
  }
}
