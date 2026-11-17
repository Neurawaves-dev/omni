import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { type Io, main, parseRenderArgs } from './index.ts';

const run = promisify(execFile);
const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const BIN = join(PACKAGE, 'bin', 'omni.ts');
const FIXTURES = join(PACKAGE, 'test', 'fixtures');
const OUT = fileURLToPath(new URL('../../../out/test-agent/', import.meta.url));
mkdirSync(OUT, { recursive: true });
afterAll(() => rmSync(OUT, { recursive: true, force: true }));

function memoryIo(): Io & { out: string; err: string } {
  const io = {
    out: '',
    err: '',
    cwd: PACKAGE,
    isTTY: false,
    stdout: (text: string) => {
      io.out += text;
    },
    stderr: (text: string) => {
      io.err += text;
    },
  };
  return io;
}

async function ffprobe(
  file: string,
): Promise<{ width: number; height: number; nb_read_frames: string; codec_name: string }> {
  const { stdout } = await run('ffprobe', [
    '-v',
    'error',
    '-count_frames',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=width,height,nb_read_frames,codec_name',
    '-of',
    'json',
    file,
  ]);
  return (JSON.parse(stdout) as { streams: [never] }).streams[0];
}

describe('parseRenderArgs', () => {
  it('reads every render option', () => {
    expect(
      parseRenderArgs([
        'scene.ts',
        '-o',
        'out.mp4',
        '--codec',
        'h264-nvenc',
        '--workers',
        '2',
        '--frames',
        '0-89',
        '--preset',
        '9:16-1080p30',
        '--audio',
        'voice.wav',
        '--crf',
        '20',
        '--background',
        'none',
        '--no-cache',
        '--json',
      ]),
    ).toEqual({
      module: 'scene.ts',
      output: 'out.mp4',
      codec: 'h264-nvenc',
      workers: 2,
      frames: '0-89',
      preset: '9:16-1080p30',
      audio: 'voice.wav',
      mixAudio: true,
      crf: 20,
      lossless: false,
      background: null,
      cache: false,
      hashes: false,
      json: true,
    });
  });

  it('rejects missing outputs, unknown codecs, bad worker counts and extra modules', () => {
    expect(() => parseRenderArgs(['scene.ts'])).toThrow('Missing -o');
    expect(() => parseRenderArgs(['scene.ts', '-o', 'a.mp4', '--codec', 'divx'])).toThrow('Unknown codec');
    expect(() => parseRenderArgs(['scene.ts', '-o', 'a.mp4', '--workers', '0'])).toThrow('--workers');
    expect(() => parseRenderArgs(['a.ts', 'b.ts', '-o', 'a.mp4'])).toThrow('exactly one module');
    expect(() => parseRenderArgs(['a.ts', '-o', 'a.mp4', '--speed', '2'])).toThrow();
  });

  it('reads the audio options: loudness in LUFS or by platform, WAV format, no audio', () => {
    expect(parseRenderArgs(['s.ts', '-o', 'a.wav', '--loudness', '-14', '--audio-format', 'f32'])).toMatchObject({
      loudness: { target: -14 },
      audioFormat: 'f32',
      mixAudio: true,
    });
    expect(parseRenderArgs(['s.ts', '-o', 'a.mp4', '--loudness', 'youtube', '--no-audio'])).toMatchObject({
      loudness: { platform: 'youtube' },
      mixAudio: false,
    });
    expect(() => parseRenderArgs(['s.ts', '-o', 'a.mp4', '--loudness', 'youtub'])).toThrow('Did you mean "youtube"?');
    expect(() => parseRenderArgs(['s.ts', '-o', 'a.mp4', '--loudness', '3'])).toThrow('--loudness');
    expect(() => parseRenderArgs(['s.ts', '-o', 'a.wav', '--audio-format', 'mp3'])).toThrow('--audio-format');
    expect(() => parseRenderArgs(['s.ts', '-o', 'a.mp4', '--audio', 'v.wav', '--no-audio'])).toThrow('not both');
  });
});

describe('omni CLI', () => {
  it('prints usage, and exits 2 on unknown commands', async () => {
    const io = memoryIo();
    expect(await main(['help'], io)).toBe(0);
    expect(io.out).toContain('omni render <module.ts|scene.json> -o <file>');
    expect(io.out).toContain('omni scene check <scene.json>');
    expect(await main(['launch'], io)).toBe(2);
    expect(io.err).toContain('Unknown command "launch"');
  });

  it('lists presets', async () => {
    const io = memoryIo();
    expect(await main(['presets'], io)).toBe(0);
    expect(io.out).toContain('9:16-1080p30');
    expect(io.out).toContain('1080x1920');
  });

  it('renders a module to MP4 from the bin, and reports time and memory as JSON', async () => {
    const output = join(OUT, 'card.mp4');
    const { stdout } = await run(
      process.execPath,
      [BIN, 'render', join(FIXTURES, 'card.ts'), '-o', output, '--frames', '0-14', '--json'],
      {
        env: { ...process.env, NODE_NO_WARNINGS: '1' },
      },
    );
    const result = JSON.parse(stdout) as {
      frames: number;
      msPerFrame: number;
      peakRssBytes: number;
      encoder: { encoder: string };
    };
    expect(result.frames).toBe(15);
    expect(result.msPerFrame).toBeGreaterThan(0);
    expect(result.peakRssBytes).toBeGreaterThan(0);
    expect(result.encoder.encoder).toBe('libx264');
    expect(await ffprobe(output)).toMatchObject({ codec_name: 'h264', width: 320, height: 180, nb_read_frames: '15' });
  });

  it('creates the output folder when it does not exist, with and without an audio graph', async () => {
    for (const scene of ['card.ts', 'beeps.ts']) {
      const io = memoryIo();
      const output = join(OUT, `fresh-${scene}`, 'nested', 'clip.mp4');
      expect(await main(['render', join(FIXTURES, scene), '-o', output, '--frames', '0-4'], io), io.out + io.err).toBe(
        0,
      );
      expect(existsSync(output)).toBe(true);
    }
  });

  it('scales a fixed-size composition to a preset with the same aspect ratio', async () => {
    const io = memoryIo();
    const output = join(OUT, 'card-720.mp4');
    expect(await main(['render', join(FIXTURES, 'card.ts'), '-o', output, '--preset', '16:9-720p30'], io)).toBe(0);
    expect(io.out).toContain('1280x720');
    expect(await ffprobe(output)).toMatchObject({ width: 1280, height: 720, nb_read_frames: '30' });
  });

  it('passes the preset to a module that exports a function', async () => {
    const io = memoryIo();
    const output = join(OUT, 'sized-vertical.mp4');
    expect(await main(['render', join(FIXTURES, 'sized.ts'), '-o', output, '--preset', '9:16-720p30'], io)).toBe(0);
    expect(await ffprobe(output)).toMatchObject({ width: 720, height: 1280 });
  });

  it('renders a named export with two workers', async () => {
    const io = memoryIo();
    const output = join(OUT, 'square.webm');
    expect(
      await main(['render', join(FIXTURES, 'card.ts'), '--export', 'square', '-o', output, '--workers', '2'], io),
    ).toBe(0);
    expect(io.out).toContain('2 workers');
    expect(await ffprobe(output)).toMatchObject({ codec_name: 'vp9', width: 200, nb_read_frames: '15' });
  });

  it('explains render errors with their code and hint', async () => {
    const io = memoryIo();
    expect(
      await main(['render', join(FIXTURES, 'card.ts'), '-o', join(OUT, 'x.mp4'), '--preset', '1:1-1080p30'], io),
    ).toBe(1);
    expect(io.err).toContain('OMNI_RENDER_BAD_PRESET');
    expect(io.err).toContain('hint:');
    expect(await main(['render', join(FIXTURES, 'missing.ts'), '-o', join(OUT, 'x.mp4')], io)).toBe(1);
    expect(io.err).toContain('OMNI_RENDER_BAD_SOURCE');
    expect(await main(['render', join(FIXTURES, 'card.ts'), '-o', join(OUT, 'x.mp4'), '--frames', '0-99'], io)).toBe(1);
    expect(io.err).toContain('OMNI_RENDER_BAD_RANGE');
    expect(existsSync(join(OUT, 'x.mp4'))).toBe(false);
  });
});

type AudioStream = { codec_name: string; sample_rate: string; channels: number; duration?: string };

async function audioStreams(file: string): Promise<AudioStream[]> {
  const { stdout } = await run('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'a',
    '-show_entries',
    'stream=codec_name,sample_rate,channels,duration',
    '-of',
    'json',
    file,
  ]);
  return (JSON.parse(stdout) as { streams: AudioStream[] }).streams;
}

describe('omni render with audio', () => {
  it('mixes the composition audio graph and muxes it as a 48 kHz stereo AAC stream', async () => {
    const io = memoryIo();
    const output = join(OUT, 'beeps.mp4');
    expect(await main(['render', join(FIXTURES, 'beeps.ts'), '-o', output, '--json'], io)).toBe(0);
    const result = JSON.parse(io.out) as {
      frames: number;
      audio: { source: string; integrated: number; truePeak: number; realtime: number; sampleRate: number };
    };
    expect(result.frames).toBe(45);
    expect(result.audio).toMatchObject({ source: 'mixed', sampleRate: 48_000 });
    expect(Math.abs(result.audio.integrated + 16)).toBeLessThan(0.5);
    expect(result.audio.truePeak).toBeLessThanOrEqual(-1);
    expect(result.audio.realtime).toBeGreaterThan(1);
    const [stream, ...rest] = await audioStreams(output);
    expect(rest).toEqual([]);
    expect(stream).toMatchObject({ codec_name: 'aac', sample_rate: '48000', channels: 2 });
    expect(Math.abs(Number(stream?.duration) - 1.5)).toBeLessThan(0.05);
    expect(readdirSync(OUT).filter((name) => name.startsWith('.omni-audio-'))).toEqual([]);
  });

  it('renders a .wav output as the mix alone, normalized with --loudness', async () => {
    const io = memoryIo();
    const output = join(OUT, 'beeps.wav');
    expect(
      await main(
        ['render', join(FIXTURES, 'beeps.ts'), '-o', output, '--loudness', '-20', '--audio-format', 's16'],
        io,
      ),
    ).toBe(0);
    expect(io.out).toMatch(/audio: 48 kHz stereo mix, -20\.0 LUFS/);
    expect(await audioStreams(output)).toMatchObject([{ codec_name: 'pcm_s16le', sample_rate: '48000', channels: 2 }]);
  });

  it('muxes Opus into WebM from two workers, and leaves audio out with --no-audio or a GIF', async () => {
    const io = memoryIo();
    const webm = join(OUT, 'beeps.webm');
    expect(await main(['render', join(FIXTURES, 'beeps.ts'), '-o', webm, '--workers', '2'], io)).toBe(0);
    expect(await audioStreams(webm)).toMatchObject([{ codec_name: 'opus', sample_rate: '48000', channels: 2 }]);
    const silent = join(OUT, 'beeps-silent.mp4');
    expect(await main(['render', join(FIXTURES, 'beeps.ts'), '-o', silent, '--no-audio'], io)).toBe(0);
    expect(await audioStreams(silent)).toEqual([]);
    expect(io.out).toContain('audio: none (--no-audio)');
    const gif = join(OUT, 'beeps.gif');
    expect(await main(['render', join(FIXTURES, 'beeps.ts'), '-o', gif, '--frames', '0-9'], io)).toBe(0);
    expect(io.out).toContain('audio: none (gif output has no audio)');
  });
});
