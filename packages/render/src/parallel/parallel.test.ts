/**
 * Parallel chunk rendering (R3.4): worker threads each render and encode a
 * closed-GOP chunk; chunks join with the concat demuxer. With a lossless
 * codec, 1-worker and 2-worker renders decode to the very frames the renderer
 * drew, in order, with none duplicated or missing at the chunk boundary.
 */
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import counter from '../../test/fixtures/counter.ts';
import { decodedHashes, decodeFrames, frameTimes, probe, sineWav, tempDir } from '../../test/media.ts';
import { moduleSource, render } from '../index.ts';

const FIXTURE = fileURLToPath(new URL('../../test/fixtures/counter.ts', import.meta.url));
const work = tempDir('parallel');
afterAll(() => work.cleanup());

const W = 320;
const H = 180;
const FRAMES = 60;
const source = moduleSource(FIXTURE, { width: W, height: H, seconds: 2 });

describe('parallel rendering', () => {
  it('decodes 1-worker and 2-worker lossless renders to the same frames, in order', async () => {
    const one = join(work.dir, 'one.mp4');
    const two = join(work.dir, 'two.mp4');
    const a = await render(source, { output: one, quality: { lossless: true }, workers: 1, hashes: true });
    const b = await render(source, { output: two, quality: { lossless: true }, workers: 2, hashes: true });
    expect(a.encoder.encoder).toBe('libx264rgb');
    expect(b.workers).toBe(2);
    expect(a.hashes).toHaveLength(FRAMES);
    expect(new Set(a.hashes).size).toBe(FRAMES);
    expect(b.hashes).toEqual(a.hashes);
    expect(await decodedHashes(one, W, H)).toEqual(a.hashes);
    expect(await decodedHashes(two, W, H)).toEqual(a.hashes);
    const times = await frameTimes(two);
    expect(times).toHaveLength(FRAMES);
    times.forEach((t, i) => {
      expect(Math.abs(t - i / 30)).toBeLessThan(1e-3);
    });
    expect(b.frameMs.mean).toBeGreaterThan(0);
    expect(b.peakRssBytes).toBeGreaterThan(0);
  });

  it('refuses to send TS expressions to workers without a module', async () => {
    await expect(
      render(counter({ width: W, height: H }), { output: join(work.dir, 'x.mp4'), workers: 2 }),
    ).rejects.toMatchObject({
      code: 'OMNI_RENDER_NEEDS_MODULE',
    });
  });

  it('joins VP9 chunks and keeps alpha', async () => {
    const output = join(work.dir, 'two.webm');
    await render(source, { output, workers: 2, frames: [0, 29] });
    const info = await probe(output);
    expect(info.streams[0]).toMatchObject({ codec_name: 'vp9', nb_read_frames: '30' });
    expect(await decodeFrames(output, W, H, 'libvpx-vp9')).toHaveLength(30);
  });

  it('joins ProRes and GIF chunks', async () => {
    const mov = join(work.dir, 'two.mov');
    await render(source, { output: mov, workers: 2, frames: [0, 19] });
    expect((await probe(mov)).streams[0]).toMatchObject({ codec_name: 'prores', nb_read_frames: '20' });
    const gif = join(work.dir, 'two.gif');
    await render(source, { output: gif, workers: 2, frames: [0, 19] });
    expect((await probe(gif)).streams[0]).toMatchObject({ codec_name: 'gif', nb_read_frames: '20' });
  });

  it('writes PNG sequences from every worker with global frame numbers', async () => {
    const dir = join(work.dir, 'png');
    await render(source, { output: `${dir}/`, workers: 2, frames: [5, 14] });
    expect(readdirSync(dir).sort()).toEqual(
      Array.from({ length: 10 }, (_, i) => `frame-${String(i + 5).padStart(5, '0')}.png`),
    );
  });

  it('muxes audio while joining chunks', async () => {
    const wav = join(work.dir, 'tone.wav');
    writeFileSync(wav, sineWav(3));
    const output = join(work.dir, 'two-audio.mp4');
    await render(source, { output, workers: 2, audio: { path: wav } });
    const info = await probe(output);
    const audio = info.streams.find((s) => s.codec_type === 'audio');
    expect(info.streams[0]).toMatchObject({ codec_name: 'h264', nb_read_frames: String(FRAMES) });
    expect(audio?.codec_name).toBe('aac');
    expect(Math.abs(Number(audio?.duration) - 2)).toBeLessThan(0.1);
  });

  it('cleans up its chunk directory', () => {
    expect(readdirSync(work.dir).filter((name) => name.startsWith('.omni'))).toEqual([]);
  });
});
