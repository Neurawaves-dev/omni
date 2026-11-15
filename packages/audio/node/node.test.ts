import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composition, rect } from '@omni/core';
import { afterAll, describe, expect, it } from 'vitest';
import { audioGraph, bus, clip, encodeWav, mixHash, synth, voice } from '../src/index.ts';
import { sine } from '../test/helpers.ts';
import { audioAssetIds, loadAudioAssets, mixToWav, readWav, writeWav } from './index.ts';

const OUT = fileURLToPath(new URL('../../../out/test-audio/node/', import.meta.url));
mkdirSync(OUT, { recursive: true });
afterAll(() => rmSync(OUT, { recursive: true, force: true }));

function scene(src: string, sha256?: string) {
  return composition({
    id: 'node-scene',
    width: 16,
    height: 16,
    fps: 30,
    duration: 1,
    seed: 5,
    assets: { line: { kind: 'audio', src, ...(sha256 === undefined ? {} : { sha256 }) } },
    audio: audioGraph({
      nodes: [
        voice({ id: 'line', asset: 'line', start: 0.2, words: [{ text: 'tone', start: 0, end: 0.3 }] }),
        synth({ id: 'pop', recipe: 'pop', start: 0.1 }),
        bus({ id: 'out', inputs: ['line', 'pop'] }),
      ],
      output: 'out',
      master: { normalize: { target: -18 } },
    }),
    children: [rect({ id: 'r', fill: '#fff' })],
  });
}

describe('@omni/audio/node', () => {
  it('writes and reads WAV files', async () => {
    const data = sine({ dbfs: -6, seconds: 0.25 });
    const file = join(OUT, 'a.wav');
    await writeWav(file, data, { format: 'f32' });
    const back = await readWav(file);
    expect(back.info).toMatchObject({ sampleRate: 48_000, channels: 2, float: true, frames: 12_000 });
    expect(back.channels[0]).toEqual(data.channels[0]);
    await expect(readWav(join(OUT, 'missing.wav'))).rejects.toMatchObject({ code: 'OMNI_AUDIO_ASSET_LOAD' });
  });

  it('loads audio assets: checks sha256, resamples to 48 kHz, refuses URLs', async () => {
    const tone = sine({ dbfs: -12, seconds: 0.5, channels: 1 });
    const at44 = { sampleRate: 44_100, channels: [new Float32Array(22_050).map((_, i) => 0.25 * Math.sin(i / 7))] };
    const bytes = encodeWav(at44, { format: 's16' });
    writeFileSync(join(OUT, 'line.wav'), bytes);
    const sha = createHash('sha256').update(bytes).digest('hex');
    const ir = scene('line.wav', sha);
    expect(audioAssetIds(ir)).toEqual(['line']);
    const assets = await loadAudioAssets(ir, { baseDir: OUT });
    expect(assets.line?.sampleRate).toBe(48_000);
    expect(assets.line?.channels[0]?.length).toBe(24_000);
    await expect(loadAudioAssets(scene('line.wav', '0'.repeat(64)), { baseDir: OUT })).rejects.toMatchObject({
      code: 'OMNI_AUDIO_ASSET_HASH',
    });
    await expect(loadAudioAssets(scene('https://example.com/line.wav'), { baseDir: OUT })).rejects.toMatchObject({
      code: 'OMNI_AUDIO_ASSET_LOAD',
    });
    await expect(loadAudioAssets(scene('nope.wav'), { baseDir: OUT })).rejects.toMatchObject({
      code: 'OMNI_AUDIO_ASSET_LOAD',
    });
    expect(tone.channels.length).toBe(1);
  });

  it('mixes a composition to a WAV with timing and loudness, the same bits every time', async () => {
    writeFileSync(join(OUT, 'line.wav'), encodeWav(sine({ dbfs: -10, seconds: 0.5, channels: 1 }), { format: 'f32' }));
    const ir = scene('line.wav');
    const a = await mixToWav(ir, join(OUT, 'mix.wav'), { baseDir: OUT, format: 's24' });
    const b = await mixToWav(ir, join(OUT, 'mix-f32.wav'), { baseDir: OUT, format: 'f32' });
    expect(a.output).toBe(join(OUT, 'mix.wav'));
    expect(a.frames).toBe(48_000);
    expect(a.realtime).toBeGreaterThan(1);
    expect(Math.abs((a.loudness?.integrated ?? 0) + 18)).toBeLessThan(0.5);
    expect(mixHash(a.audio)).toBe(mixHash(b.audio));
    const written = await readWav(join(OUT, 'mix-f32.wav'));
    expect(mixHash(written)).toBe(mixHash(b.audio));
    expect((await readWav(join(OUT, 'mix.wav'))).info.bits).toBe(24);
  });

  it('explains a clip whose asset the composition lacks', async () => {
    const ir = composition({
      id: 'x',
      width: 8,
      height: 8,
      fps: 30,
      duration: 1,
      audio: audioGraph({ nodes: [clip({ id: 'c', asset: 'ghost' })], output: 'c' }),
      children: [],
    });
    await expect(loadAudioAssets(ir)).rejects.toMatchObject({ code: 'OMNI_AUDIO_UNKNOWN_ASSET' });
  });
});
