import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative as relativePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { type Io, main, parseSpeechArgs } from './index.ts';

const OUT = fileURLToPath(new URL('../../../out/test-agent-speech/', import.meta.url));
const MODULE = fileURLToPath(new URL('../test/fixtures/voice-module.ts', import.meta.url));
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
    const savedProvider = process.env.OMNI_VOICE_PROVIDER;
    delete process.env.NEURAWAVES_API_KEY;
    delete process.env.OMNI_VOICE_PROVIDER;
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
      if (savedProvider !== undefined) process.env.OMNI_VOICE_PROVIDER = savedProvider;
    }
  });

  it('narrates through a provider module from --provider module:<path> or OMNI_VOICE_PROVIDER', async () => {
    const saved = process.env.OMNI_VOICE_PROVIDER;
    try {
      writeFileSync(join(OUT, 'script.txt'), SCRIPT);
      const io = memoryIo();
      const args = ['voice', 'script.txt', '-o', 'module.wav', '--json', '--voice', 'v7'];
      expect(await main([...args, '--provider', `module:${MODULE}`], io)).toBe(0);
      expect(JSON.parse(io.out)).toMatchObject({ provider: 'voice-module', cues: 2, words: 11, timing: 'exact' });
      expect(io.err).toBe('voice-module: request 1, voice v7\nvoice-module: request 2, voice v7\n');
      // A relative module path is resolved against the working directory.
      const relative = memoryIo();
      const rel = relativePath(OUT, MODULE);
      expect(await main([...args, '--provider', `module:${rel}`], relative)).toBe(0);
      expect(JSON.parse(relative.out).provider).toBe('voice-module');
      process.env.OMNI_VOICE_PROVIDER = `module:${MODULE}`;
      const fromEnv = memoryIo();
      expect(await main(['captions', 'script.txt', '-o', 'module.srt'], fromEnv)).toBe(0);
      expect(fromEnv.err).toContain('voice-module: request 1');
      const overridden = memoryIo();
      expect(await main(['voice', 'script.txt', '-o', 'f.wav', '--provider', 'fake', '--json'], overridden)).toBe(0);
      expect(JSON.parse(overridden.out).provider).toBe('fake');
      process.env.OMNI_VOICE_PROVIDER = 'nonsense';
      const badEnv = memoryIo();
      expect(await main(['voice', 'script.txt', '-o', 'x.wav'], badEnv)).toBe(1);
      expect(badEnv.err).toContain('error OMNI_SPEECH_BAD_PROVIDER: OMNI_VOICE_PROVIDER: Unknown voice provider');
      const missing = memoryIo();
      expect(await main(['voice', 'script.txt', '-o', 'x.wav', '--provider', 'module:./nope.ts'], missing)).toBe(1);
      expect(missing.err).toContain('OMNI_SPEECH_BAD_PROVIDER');
      const usage = memoryIo();
      expect(await main(['voice', 'script.txt', '-o', 'x.wav', '--provider', 'other'], usage)).toBe(2);
      expect(usage.err).toContain('--provider: Unknown voice provider "other"');
    } finally {
      if (saved === undefined) delete process.env.OMNI_VOICE_PROVIDER;
      else process.env.OMNI_VOICE_PROVIDER = saved;
    }
  });
});
