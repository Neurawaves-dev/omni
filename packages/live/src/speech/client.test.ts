import { fakeProvider, type SpeechProvider } from '@omni/speech/core';
import { describe, expect, it } from 'vitest';
import { speechClient } from './client.ts';
import { createSpeechHandler } from './handler.ts';

/** The client against the handler, in process: Request objects, no sockets. */
function pair(provider: SpeechProvider = fakeProvider({ sampleRate: 16_000, chunkBytes: 4096 })) {
  const handler = createSpeechHandler(provider);
  const seen: { url: string; method: string }[] = [];
  const client = speechClient({
    endpoint: 'http://speech.invalid/api/voice/',
    headers: { 'x-session': 's1' },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      seen.push({ url: request.url, method: request.method });
      expect(request.headers.get('x-session')).toBe('s1');
      return handler(request);
    },
  });
  return { client, provider, seen };
}

describe('speech client and handler', () => {
  it('streams speech with its word timings through the endpoint, byte for byte', async () => {
    const { client, provider, seen } = pair();
    const request = { text: 'Every shape starts from a point.', lang: 'en', voice: 'narrator' };
    const direct = await provider.synthesize(request);
    const viaEndpoint = await client.synthesize(request);
    expect(viaEndpoint.meta).toEqual(direct.meta);
    expect(viaEndpoint.words).toEqual(direct.words);
    expect(viaEndpoint.bytes).toEqual(direct.bytes);
    expect(seen[0]).toEqual({ url: 'http://speech.invalid/api/voice/speech', method: 'POST' });
    const kinds: string[] = [];
    for await (const e of client.stream(request)) kinds.push(e.type);
    expect(kinds[0]).toBe('meta');
    expect(kinds.at(-1)).toBe('done');
    expect(kinds.filter((k) => k === 'audio').length).toBeGreaterThan(2);
  });

  it('transcribes and lists voices', async () => {
    const { client, provider } = pair();
    const made = await provider.synthesize({ text: 'Three make a triangle.', lang: 'en' });
    const transcript = await client.transcribe?.({ audio: made.bytes, mime: 'audio/wav', lang: 'en' });
    expect(transcript?.text).toBe('Three make a triangle.');
    expect(transcript?.words).toHaveLength(4);
    const voices = await client.voices?.({ lang: 'en' });
    expect(voices?.map((v) => v.id)).toContain('narrator');
  });

  it('turns refusals into OMNI_LIVE_SPEECH with the HTTP status and the upstream code', async () => {
    const { client } = pair();
    await expect(client.synthesize({ text: '   ' })).rejects.toMatchObject({
      code: 'OMNI_LIVE_SPEECH',
      details: { status: 400, code: 'OMNI_LIVE_SPEECH_REQUEST' },
    });
    await expect(client.synthesize({ text: 'x'.repeat(2500) })).rejects.toMatchObject({
      details: { status: 413, code: 'OMNI_SPEECH_REFUSED' },
    });
    const guarded = speechClient({
      endpoint: 'http://speech.invalid/v',
      fetch: async (input, init) =>
        createSpeechHandler(fakeProvider(), { guard: { extra: { explicit: ['forbidden'] } } })(
          new Request(input, init),
        ),
    });
    await expect(guarded.synthesize({ text: 'A forbidden word.' })).rejects.toMatchObject({
      details: { status: 400, code: 'OMNI_SPEECH_BLOCKED_TEXT' },
    });
  });

  it('reports a stream that fails after it started, and unknown routes', async () => {
    const inner = fakeProvider();
    const failing: SpeechProvider = {
      ...inner,
      async *stream(request) {
        let n = 0;
        for await (const e of inner.stream(request)) {
          yield e;
          if (++n === 2) throw new Error('voice went away');
        }
      },
    };
    const { client } = pair(failing);
    await expect(client.synthesize({ text: 'Hello there.' })).rejects.toMatchObject({
      code: 'OMNI_LIVE_SPEECH',
      details: { status: 502 },
    });
    const handler = createSpeechHandler(inner);
    expect((await handler(new Request('http://x.invalid/elsewhere'))).status).toBe(404);
    expect((await handler(new Request('http://x.invalid/speech'))).status).toBe(405);
    expect((await handler(new Request('http://x.invalid/speech', { method: 'POST', body: 'nope' }))).status).toBe(400);
  });
});
