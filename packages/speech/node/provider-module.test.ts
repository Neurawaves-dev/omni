/** Choosing providers by name, and loading provider modules (test/provider-modules). */
import { fileURLToPath } from 'node:url';
import { isOmniError } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { narrate } from '../src/narrate/narrate.ts';
import {
  absoluteProviderSpec,
  ffmpegDecoder,
  loadProvider,
  moduleError,
  parseProviderSpec,
  providerProblems,
  VOICE_PROVIDER_ENV,
} from './index.ts';

const MODULES = fileURLToPath(new URL('../test/provider-modules/', import.meta.url));
const standalone = `module:${MODULES}standalone.ts`;
const broken = `module:${MODULES}broken.ts`;

describe('provider specs', () => {
  it('parses fake, neurawaves and module:<absolute path>, and refuses anything else', () => {
    expect(parseProviderSpec('fake')).toEqual({ kind: 'fake' });
    expect(parseProviderSpec(' neurawaves ')).toEqual({ kind: 'neurawaves' });
    expect(parseProviderSpec('module:/opt/voice/index.ts')).toEqual({ kind: 'module', path: '/opt/voice/index.ts' });
    for (const bad of ['', 'Fake', 'module:', 'module:voice/index.ts', 'file:/x.ts']) {
      expect(() => parseProviderSpec(bad), bad).toThrow(expect.objectContaining({ code: 'OMNI_SPEECH_BAD_PROVIDER' }));
    }
    expect(absoluteProviderSpec('module:voice/index.ts', '/home/me')).toBe('module:/home/me/voice/index.ts');
    expect(absoluteProviderSpec('module:/abs.ts', '/home/me')).toBe('module:/abs.ts');
    expect(absoluteProviderSpec('fake', '/home/me')).toBe('fake');
  });

  it('defaults to OMNI_VOICE_PROVIDER, then to Neurawaves', async () => {
    expect((await loadProvider(undefined, { env: { [VOICE_PROVIDER_ENV]: 'fake' } })).id).toBe('fake');
    expect((await loadProvider(undefined, { env: { [VOICE_PROVIDER_ENV]: standalone } })).id).toBe('standalone');
    expect((await loadProvider('fake', { env: { [VOICE_PROVIDER_ENV]: standalone } })).id).toBe('fake');
    await expect(loadProvider(undefined, { env: { [VOICE_PROVIDER_ENV]: 'nope' } })).rejects.toMatchObject({
      code: 'OMNI_SPEECH_BAD_PROVIDER',
      message: expect.stringContaining(VOICE_PROVIDER_ENV),
    });
    const saved = process.env.NEURAWAVES_API_KEY;
    delete process.env.NEURAWAVES_API_KEY;
    try {
      await expect(loadProvider(undefined, { env: {} })).rejects.toMatchObject({ code: 'OMNI_SPEECH_NO_KEY' });
      await expect(loadProvider(undefined, { env: { [VOICE_PROVIDER_ENV]: ' ' } })).rejects.toMatchObject({
        code: 'OMNI_SPEECH_NO_KEY',
      });
    } finally {
      if (saved !== undefined) process.env.NEURAWAVES_API_KEY = saved;
    }
    const nw = await loadProvider('neurawaves', { voice: 'v1', options: { apiKey: 'nwk_test_x' } });
    expect(nw.id).toBe('neurawaves');
  });
});

describe('provider modules', () => {
  it('loads a module, passes it the voice and a log, and narrates through it', async () => {
    const lines: string[] = [];
    const provider = await loadProvider(standalone, { voice: 'tone', log: (line) => lines.push(line) });
    expect(provider.id).toBe('standalone');
    expect(provider.capabilities).toEqual({ directions: false, maxTextBytes: 500, speed: { min: 0.5, max: 2 } });
    expect(Object.isFrozen(provider.capabilities)).toBe(true);
    const n = await narrate('Every shape starts from a {show dot}point.', { provider, decoder: ffmpegDecoder });
    expect(n.provider).toBe('standalone');
    expect(n.alignment.ratio).toBe(1);
    expect(n.cues[0]?.start).toBeCloseTo(n.words[5]?.start as number, 6);
    expect(lines).toEqual(['standalone: 32 bytes, voice tone']);
    expect(await provider.voices?.()).toEqual([{ id: 'tone', name: 'Tone', languages: ['en'], default: true }]);
  });

  it('passes realtime transcription through, with module errors turned into OmniErrors', async () => {
    const provider = await loadProvider(standalone);
    const live = provider.listen?.({ sampleRate: 16_000 });
    expect(live).toBeDefined();
    if (live === undefined) return;
    const seen: string[] = [];
    live.on((e) => seen.push(e.type));
    await live.started;
    live.send(new Uint8Array(16_000));
    live.finalize();
    await expect(live.nextTurn()).resolves.toMatchObject({ text: 'heard 500 ms', userTurn: true });
    await expect(live.close()).resolves.toEqual({ seconds: 1 });
    expect(seen).toEqual(['committed']);
    const refused = provider.listen?.({ terms: ['refuse'] });
    await expect(refused?.started).rejects.toSatisfy(isOmniError);
    await expect(refused?.nextTurn()).rejects.toMatchObject({ code: 'OMNI_SPEECH_BAD_OPTIONS' });
    expect((await loadProvider('fake')).listen).toBeUndefined();
  });

  it('turns coded module errors into OmniErrors with their code, hint and details', async () => {
    const provider = await loadProvider(standalone);
    const error = await provider.synthesize({ text: '' }).catch((e: unknown) => e);
    expect(isOmniError(error)).toBe(true);
    expect(error).toMatchObject({
      code: 'OMNI_SPEECH_BAD_OPTIONS',
      hint: expect.stringContaining('standalone test provider'),
      details: { provider: 'standalone' },
      docAnchor: 'docs/agents/errors.md#omni_speech_bad_options',
    });
    const streamError = await (async () => {
      for await (const _ of provider.stream({ text: 'x', speed: 9 })) {
        // never reached
      }
    })().catch((e: unknown) => e);
    expect(streamError).toMatchObject({ code: 'OMNI_SPEECH_BAD_OPTIONS' });
    await expect(loadProvider(broken, { options: { mode: 'no-key' } })).rejects.toMatchObject({
      code: 'OMNI_SPEECH_NO_KEY',
      hint: 'Set BROKEN_KEY.',
    });
  });

  it('wraps uncoded module errors as OMNI_SPEECH_STREAM_FAILED and keeps aborts as they are', async () => {
    const provider = await loadProvider(broken);
    await expect(provider.synthesize({ text: 'hi' })).rejects.toMatchObject({
      code: 'OMNI_SPEECH_STREAM_FAILED',
      message: 'The broken provider failed: Upstream said no.',
      details: { kind: 'module', provider: 'broken', code: 'upstream_502', status: 502 },
    });
    const streamError = await (async () => {
      for await (const _ of provider.stream({ text: 'hi' })) {
        // never reached
      }
    })().catch((e: unknown) => e);
    expect(streamError).toMatchObject({ code: 'OMNI_SPEECH_STREAM_FAILED', details: { kind: 'module' } });
    const abort = new AbortController();
    abort.abort();
    const aborted = new DOMException('stop', 'AbortError');
    expect(moduleError(aborted, 'x', abort.signal)).toBe(aborted);
  });

  it('refuses a missing file, a module without createProvider and a result that is not a provider', async () => {
    await expect(loadProvider(`module:${MODULES}missing.ts`)).rejects.toMatchObject({
      code: 'OMNI_SPEECH_BAD_PROVIDER',
      message: expect.stringContaining('no provider module'),
    });
    await expect(loadProvider(`module:${MODULES}`)).rejects.toMatchObject({ code: 'OMNI_SPEECH_BAD_PROVIDER' });
    await expect(loadProvider(`module:${MODULES}not-a-provider.ts`)).rejects.toMatchObject({
      code: 'OMNI_SPEECH_BAD_PROVIDER',
      message: expect.stringContaining('createProvider'),
    });
    const shape = await loadProvider(broken, { options: { mode: 'shape' } }).catch((e: unknown) => e);
    expect(shape).toMatchObject({ code: 'OMNI_SPEECH_BAD_PROVIDER' });
    expect((shape as { details: { problems: string[] } }).details.problems).toEqual([
      'id is not a non-empty string',
      'capabilities.directions is not a boolean',
      'capabilities.maxTextBytes is not a positive integer',
      'capabilities.speed is not { min, max } with 0 < min <= 1 <= max',
      'stream is not a function',
      'synthesize is not a function',
    ]);
    expect(providerProblems(null)).toEqual(['it is not an object']);
  });
});
