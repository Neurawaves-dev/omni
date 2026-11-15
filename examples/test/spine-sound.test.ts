/**
 * Golden test for the sound reference scene examples/spine/sound.ts: the
 * committed voice line is what its generator makes, the beats are found at
 * 120 BPM, the mix hashes (BLAKE3 of the float32 samples) to the committed
 * value twice in a row, it meets its loudness target and ceiling, and the
 * frames hash to the committed values.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { mixHash } from '@omni/audio';
import { describe, expect, it } from 'vitest';
import { makeVoice, VOICE_PATH, VOICE_WORDS } from '../spine/make-voice.ts';
import sound, { beatAnalysis, VOICE_SHA256, VOICE_START } from '../spine/sound.ts';
import { environment, GOLDEN_FRAMES, hashFrames } from './golden.ts';
import { mixScene, readSoundGolden, SOUND_SPINE } from './sound-golden.ts';

const run = promisify(execFile);

describe('reference scene spine/sound', () => {
  it('is 10 s at 1080p30 with an audio graph, beat and word anchors, and the voice asset', () => {
    expect(sound).toMatchObject({ width: 1920, height: 1080, fps: { num: 30, den: 1 }, durationFrames: 300 });
    expect(sound.assets.voice?.sha256).toBe(VOICE_SHA256);
    expect(Object.keys(sound.audio.nodes as object).length).toBeGreaterThan(20);
    expect(sound.anchors['beat-4']?.kind).toBe('beat');
    expect(sound.anchors['word-2']).toMatchObject({
      kind: 'word',
      ref: 'sound',
      time: VOICE_START + (VOICE_WORDS[2]?.start ?? 0),
    });
  });

  it('commits the exact voice line the generator makes', () => {
    expect(createHash('sha256').update(readFileSync(VOICE_PATH)).digest('hex')).toBe(VOICE_SHA256);
    expect(createHash('sha256').update(makeVoice()).digest('hex')).toBe(VOICE_SHA256);
  });

  it('finds the music bed at 120 BPM with a beat every half second', () => {
    expect(Math.abs(beatAnalysis.tempo - 120)).toBeLessThan(1);
    expect(beatAnalysis.beats).toHaveLength(20);
    beatAnalysis.beats.forEach((t, i) => {
      expect(Math.abs(t - i * 0.5)).toBeLessThan(0.015);
    });
  });

  it('mixes to the golden BLAKE3 twice, at -14 LUFS under the -1 dBTP ceiling', async () => {
    const golden = readSoundGolden();
    const first = await mixScene(sound);
    const second = await mixScene(sound);
    expect(mixHash(second.audio)).toBe(mixHash(first.audio));
    expect(Math.abs((first.loudness?.integrated ?? 0) + 14)).toBeLessThanOrEqual(0.5);
    expect(first.loudness?.truePeak).toBeLessThanOrEqual(-1);
    expect(first.normalization).toMatchObject({ platform: 'youtube', target: -14, reached: true });
    expect(first.frames).toBe(golden.audio.frames);
    const recorded = JSON.stringify(golden.recordedWith);
    expect(mixHash(first.audio), `mix (recorded with ${recorded}, now ${JSON.stringify(environment())})`).toBe(
      golden.audio.blake3,
    );
  });

  it('matches the golden frame hashes', async () => {
    const golden = readSoundGolden();
    const frames = await hashFrames(sound, GOLDEN_FRAMES, SOUND_SPINE);
    for (const frame of GOLDEN_FRAMES)
      expect(frames[String(frame)], `frame ${frame}`).toBe(golden.frames[String(frame)]);
  });

  it('renders to MP4 through omni render with a 48 kHz stereo audio stream', async () => {
    const out = fileURLToPath(new URL('../../out/test-examples/', import.meta.url));
    mkdirSync(out, { recursive: true });
    try {
      const file = join(out, 'sound-2s.mp4');
      const bin = fileURLToPath(new URL('../../packages/agent/bin/omni.ts', import.meta.url));
      const scene = fileURLToPath(new URL('../spine/sound.ts', import.meta.url));
      await run(process.execPath, [bin, 'render', scene, '-o', file, '--frames', '0-59'], {
        env: { ...process.env, NODE_NO_WARNINGS: '1' },
      });
      const { stdout } = await run('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type,codec_name,sample_rate,channels,duration',
        '-of',
        'json',
        file,
      ]);
      const streams = (JSON.parse(stdout) as { streams: Record<string, string | number>[] }).streams;
      expect(streams.map((s) => s.codec_type)).toEqual(['video', 'audio']);
      expect(streams[1]).toMatchObject({ codec_name: 'aac', sample_rate: '48000', channels: 2 });
      expect(Math.abs(Number(streams[1]?.duration) - 2)).toBeLessThan(0.05);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
