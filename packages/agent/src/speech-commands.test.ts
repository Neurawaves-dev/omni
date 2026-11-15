import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { type Io, main, parseSpeechArgs } from './index.ts';

const OUT = fileURLToPath(new URL('../../../out/test-agent-speech/', import.meta.url));
mkdirSync(OUT, { recursive: true });
afterAll(() => rmSync(OUT, { recursive: true, force: true }));

function memoryIo(): Io & { out: string; err: string } {
  const io = {
    out: '',
    err: '',
    cwd: OUT,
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

const SCRIPT = 'Every shape starts from a {show dot}point. {pause 0.3}Two dots draw a {show line}line.\n';

describe('omni voice and omni captions', () => {
  it('parses their options and refuses bad ones', () => {
    expect(
      parseSpeechArgs('voice', ['s.txt', '-o', 'v.wav', '--provider', 'fake', '--speed', '1.25', '--lang', 'fr']),
    ).toMatchObject({
      input: 's.txt',
      output: 'v.wav',
      provider: 'fake',
      speed: 1.25,
      lang: 'fr',
      wordTiming: true,
    });
    expect(() => parseSpeechArgs('voice', ['s.txt', '-o', 'v.mp3'])).toThrow(/\.wav/);
    expect(() => parseSpeechArgs('captions', ['s.txt', '-o', 'c.txt'])).toThrow(/srt/);
    expect(() => parseSpeechArgs('voice', ['s.txt', '-o', 'v.wav', '--speed', '3'])).toThrow(/speed/);
  });

  it('narrates a script to a WAV and its JSON, then writes captions from the JSON', async () => {
    writeFileSync(join(OUT, 'script.txt'), SCRIPT);
    const io = memoryIo();
    expect(await main(['voice', 'script.txt', '-o', 'voice.wav', '--provider', 'fake', '--json'], io)).toBe(0);
    const summary = JSON.parse(io.out) as { wav: string; json: string; cues: number; words: number; timing: string };
    expect(summary).toMatchObject({ cues: 2, words: 11, timing: 'exact' });
    expect(existsSync(summary.wav)).toBe(true);
    const data = JSON.parse(readFileSync(summary.json, 'utf8')) as { cues: { id: string }[]; sha256: string };
    expect(data.cues.map((c) => c.id)).toEqual(['cue-0', 'cue-1']);
    expect(data.sha256).toMatch(/^[0-9a-f]{64}$/);
    for (const ext of ['srt', 'vtt', 'ass']) {
      const c = memoryIo();
      expect(await main(['captions', 'voice.json', '-o', `voice.${ext}`, '--karaoke'], c)).toBe(0);
      expect(c.out).toContain('captions');
    }
    expect(readFileSync(join(OUT, 'voice.srt'), 'utf8')).toMatch(/^1\n00:00:00,\d{3} --> /);
    expect(readFileSync(join(OUT, 'voice.vtt'), 'utf8')).toMatch(/^WEBVTT\n/);
    expect(readFileSync(join(OUT, 'voice.ass'), 'utf8')).toContain('{\\k');
    const direct = memoryIo();
    expect(
      await main(['captions', 'script.txt', '-o', 'direct.srt', '--provider', 'fake', '--format', '9:16'], direct),
    ).toBe(0);
    expect(readFileSync(join(OUT, 'direct.srt'), 'utf8')).toBe(readFileSync(join(OUT, 'voice.srt'), 'utf8'));
  });

  it('reports a missing Neurawaves key, script errors and usage errors with their exit codes', async () => {
    const saved = process.env.NEURAWAVES_API_KEY;
    delete process.env.NEURAWAVES_API_KEY;
    try {
      writeFileSync(join(OUT, 'script.txt'), SCRIPT);
      const io = memoryIo();
      expect(await main(['voice', 'script.txt', '-o', 'x.wav'], io)).toBe(1);
      expect(io.err).toContain('OMNI_SPEECH_NO_KEY');
      writeFileSync(join(OUT, 'broken.txt'), 'Hello {show dot\n');
      const broken = memoryIo();
      expect(await main(['voice', 'broken.txt', '-o', 'x.wav', '--provider', 'fake'], broken)).toBe(1);
      expect(broken.err).toContain('OMNI_SPEECH_UNCLOSED');
      const usage = memoryIo();
      expect(await main(['voice', 'script.txt'], usage)).toBe(2);
      expect(usage.err).toContain('Missing -o');
    } finally {
      if (saved !== undefined) process.env.NEURAWAVES_API_KEY = saved;
    }
  });
});
