import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { composition, ellipse, keyframes, rect, tween } from '@omni/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeFrames, probe, sineWav, tempDir } from '../../test/media.ts';
import {
  chooseEncoder,
  codecSpec,
  createFrameRenderer,
  createNodeBackend,
  type FfmpegInfo,
  findFfmpeg,
  frameHash,
  type NodeRasterBackend,
  render,
} from '../index.ts';

/** 1 s at 30 fps; a ball crosses the frame over a transparent or black background. */
const scene = (width = 160, height = 90) =>
  composition({
    id: 'encode',
    width,
    height,
    fps: 30,
    duration: 1,
    children: [
      rect({ x: width / 2, y: height / 2, width: width * 0.8, height: height * 0.6, fill: '#1e3a8a', opacity: 0.6 }),
      ellipse({
        x: tween(10, width - 10, { duration: 1, easing: 'linear' }),
        y: height / 2,
        width: 20,
        height: 20,
        fill: keyframes([
          [0, '#ef4444'],
          [1, '#22c55e'],
        ]),
      }),
    ],
  });

let ffmpeg: FfmpegInfo;
let backend: NodeRasterBackend;
const work = tempDir('encode');
let wav: string;

beforeAll(async () => {
  ffmpeg = await findFfmpeg();
  backend = await createNodeBackend();
  wav = join(work.dir, 'tone.wav');
  writeFileSync(wav, sineWav(1.5));
});

afterAll(() => {
  backend.dispose();
  work.cleanup();
});

describe('ffmpeg detection', () => {
  it('finds ffmpeg and its encoders', () => {
    expect(ffmpeg.version).not.toBe('unknown');
    for (const name of ['libx264', 'libvpx-vp9', 'prores_ks', 'png', 'gif', 'ffv1'])
      expect(ffmpeg.encoders).toContain(name);
  });
});

describe('hardware encoders', () => {
  const options = { width: 256, height: 144, fps: { num: 30, den: 1 } };

  it('uses NVENC only after it is listed and a one-frame trial passes, else falls back to libx264', async () => {
    const choice = await chooseEncoder(ffmpeg, codecSpec('h264-nvenc'), options);
    if (choice.encoder === 'h264_nvenc') {
      expect(choice.hardware).toBe(true);
      expect(choice.considered).toEqual([{ encoder: 'h264_nvenc', ok: true }]);
    } else {
      expect(choice.encoder).toBe('libx264');
      expect(choice.fallback?.from).toBe('h264_nvenc');
    }
  });

  it('falls back and records why when the trial fails', async () => {
    const choice = await chooseEncoder(ffmpeg, codecSpec('h264-nvenc'), {
      ...options,
      trial: async () => ({ ok: false, reason: 'No NVENC capable devices found' }),
    });
    expect(choice).toMatchObject({
      encoder: 'libx264',
      hardware: false,
      fallback: { from: 'h264_nvenc', reason: 'one-frame trial failed: No NVENC capable devices found' },
    });
  });

  it('falls back when ffmpeg does not list the hardware encoder', async () => {
    const without = { ...ffmpeg, encoders: new Set([...ffmpeg.encoders].filter((e) => !e.includes('nvenc'))) };
    const choice = await chooseEncoder(without, codecSpec('hevc-nvenc'), options);
    expect(choice.encoder).toBe('libx265');
    expect(choice.fallback?.reason).toContain('does not list hevc_nvenc');
  });

  it('fails clearly when no encoder works', async () => {
    const none = { ...ffmpeg, encoders: new Set<string>() };
    await expect(chooseEncoder(none, codecSpec('h264'), options)).rejects.toMatchObject({
      code: 'OMNI_RENDER_ENCODER_UNAVAILABLE',
    });
  });

  it('encodes with the chosen hardware or fallback encoder', async () => {
    const output = join(work.dir, 'nvenc.mp4');
    const result = await render(scene(256, 144), { output, codec: 'h264-nvenc' });
    const info = await probe(output);
    expect(info.streams[0]).toMatchObject({ codec_name: 'h264', width: 256, height: 144, nb_read_frames: '30' });
    expect(['h264_nvenc', 'libx264']).toContain(result.encoder.encoder);
  });
});

describe('codecs', () => {
  it('writes H.264 in MP4 with BT.709 tags', async () => {
    const output = join(work.dir, 'x264.mp4');
    const result = await render(scene(), { output });
    expect(result.encoder.encoder).toBe('libx264');
    const video = (await probe(output)).streams[0];
    expect(video).toMatchObject({
      codec_name: 'h264',
      pix_fmt: 'yuv420p',
      nb_read_frames: '30',
      color_space: 'bt709',
      color_primaries: 'bt709',
      color_transfer: 'bt709',
    });
  });

  it('writes HEVC with the hvc1 tag', async () => {
    const output = join(work.dir, 'x265.mp4');
    await render(scene(), { output, codec: 'hevc' });
    expect((await probe(output)).streams[0]).toMatchObject({
      codec_name: 'hevc',
      codec_tag_string: 'hvc1',
      nb_read_frames: '30',
    });
  });

  it('writes AV1', async () => {
    const output = join(work.dir, 'av1.mp4');
    await render(scene(), { output, codec: 'av1' });
    expect((await probe(output)).streams[0]).toMatchObject({ codec_name: 'av1', nb_read_frames: '30' });
  });

  it('writes VP9 WebM that keeps the alpha channel', async () => {
    const output = join(work.dir, 'alpha.webm');
    await render(scene(), { output });
    const frames = await decodeFrames(output, 160, 90, 'libvpx-vp9');
    expect(frames).toHaveLength(30);
    const alpha = (frames[15] as Uint8Array).filter((_, i) => i % 4 === 3);
    expect(Math.min(...alpha)).toBeLessThan(10);
    expect(Math.max(...alpha)).toBeGreaterThan(245);
    expect(alpha.some((a) => a > 120 && a < 190)).toBe(true);
  });

  it('writes ProRes 4444 that keeps the alpha channel', async () => {
    const output = join(work.dir, 'master.mov');
    await render(scene(), { output });
    const video = (await probe(output)).streams[0];
    expect(video).toMatchObject({ codec_name: 'prores', nb_read_frames: '30' });
    expect(video?.profile).toContain('4444');
    const alpha = ((await decodeFrames(output, 160, 90))[15] as Uint8Array).filter((_, i) => i % 4 === 3);
    expect(Math.min(...alpha)).toBe(0);
    expect(alpha.some((a) => a > 140 && a < 170)).toBe(true);
  });

  it('writes a GIF through a palette pass', async () => {
    const output = join(work.dir, 'loop.gif');
    await render(scene(), { output });
    expect((await probe(output)).streams[0]).toMatchObject({ codec_name: 'gif', nb_read_frames: '30' });
    expect(readdirSync(work.dir).filter((f) => f.startsWith('.omni'))).toEqual([]);
  });

  it('writes a PNG sequence numbered by frame, identical to the rendered frames', async () => {
    const dir = join(work.dir, 'frames');
    const result = await render(scene(), { output: `${dir}/`, frames: [10, 14], hashes: true });
    expect(readdirSync(dir).sort()).toEqual([10, 11, 12, 13, 14].map((n) => `frame-${String(n).padStart(5, '0')}.png`));
    const ck = backend.ck;
    const decoded = ck.MakeImageFromEncoded(readFileSync(join(dir, 'frame-00012.png')));
    const pixels = decoded?.readPixels(0, 0, {
      width: 160,
      height: 90,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB,
    }) as Uint8Array;
    decoded?.delete();
    expect(frameHash(pixels)).toBe(result.hashes?.[2]);
    const renderer = await createFrameRenderer(scene(), { backend, background: null });
    expect(frameHash(renderer.render(12))).toBe(result.hashes?.[2]);
    renderer.dispose();
  });
});

describe('audio', () => {
  it('muxes a WAV into MP4 as AAC, cut to the video', async () => {
    const output = join(work.dir, 'with-audio.mp4');
    await render(scene(), { output, audio: { path: wav } });
    const info = await probe(output);
    const audio = info.streams.find((s) => s.codec_type === 'audio');
    expect(audio).toMatchObject({ codec_name: 'aac', sample_rate: '48000' });
    expect(Number(audio?.duration)).toBeGreaterThan(0.9);
    expect(Number(audio?.duration)).toBeLessThan(1.1);
  });

  it('muxes Opus into WebM and PCM into ProRes MOV', async () => {
    const webm = join(work.dir, 'with-audio.webm');
    await render(scene(), { output: webm, audio: { path: wav } });
    expect((await probe(webm)).streams.find((s) => s.codec_type === 'audio')?.codec_name).toBe('opus');
    const mov = join(work.dir, 'with-audio.mov');
    await render(scene(), { output: mov, audio: { path: wav } });
    expect((await probe(mov)).streams.find((s) => s.codec_type === 'audio')?.codec_name).toBe('pcm_s16le');
  });

  it('picks the audio codec by container: AV1 in WebM gets Opus', async () => {
    const output = join(work.dir, 'av1-audio.webm');
    await render(scene(), { output, codec: 'av1', audio: { path: wav } });
    const info = await probe(output);
    expect(info.streams.map((s) => s.codec_name).sort()).toEqual(['av1', 'opus']);
  });

  it('starts the audio at the first rendered frame', async () => {
    const output = join(work.dir, 'offset-audio.mp4');
    await render(scene(), { output, audio: { path: wav }, frames: [15, 29] });
    const audio = (await probe(output)).streams.find((s) => s.codec_type === 'audio');
    expect(Number(audio?.duration)).toBeGreaterThan(0.4);
    expect(Number(audio?.duration)).toBeLessThan(0.6);
  });

  it('refuses audio for formats without it', async () => {
    await expect(render(scene(), { output: join(work.dir, 'a.gif'), audio: { path: wav } })).rejects.toMatchObject({
      code: 'OMNI_RENDER_AUDIO',
    });
  });
});

describe('errors', () => {
  it('rejects a codec that does not fit the file', async () => {
    await expect(render(scene(), { output: join(work.dir, 'a.webm'), codec: 'prores' })).rejects.toMatchObject({
      code: 'OMNI_RENDER_BAD_CODEC',
    });
  });

  it('reports ffmpeg failures with its message', async () => {
    const error = await render(scene(), { output: '/proc/omni-cannot-write.mp4' }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'OMNI_RENDER_ENCODE_FAILED' });
    expect((error as Error).message).toContain('/proc/omni-cannot-write.mp4');
  });
});
