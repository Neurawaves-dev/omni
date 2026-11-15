/**
 * The Neurawaves adapter against a local mock of the API (test/mock-neurawaves.ts),
 * which speaks the contract's exact event format. Nothing leaves 127.0.0.1
 * and nothing is spent. Speech comes from the fake provider, encoded to MP3
 * with ffmpeg, so decoding runs the real path.
 */
import { inspect } from 'node:util';
import { decodeWav } from '@omni/audio';
import { findFfmpeg, runProcess } from '@omni/render';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fakePlan, fakeProvider } from '../src/fake/fake-provider.ts';
import { narrate } from '../src/narrate/narrate.ts';
import { type MockSpeech, type MockWord, startMock } from '../test/mock-neurawaves.ts';
import { ffmpegDecoder } from './ffmpeg-decode.ts';
import { neurawaves } from './index.ts';

const KEY = `nwk_live_${'LocalMockKeyNotARealSecret_'.padEnd(43, 'x')}`;
const fake = fakeProvider();

async function toMp3(wav: Uint8Array): Promise<Uint8Array> {
  const ffmpeg = await findFfmpeg();
  const r = await runProcess(
    ffmpeg.path,
    ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-f', 'mp3', '-b:a', '64k', '-ar', '44100', 'pipe:1'],
    wav,
  );
  if (r.code !== 0) throw new Error(r.stderr);
  return new Uint8Array(r.stdout);
}

/** What the mock says for a TTS body: the fake's speech in the format asked for. */
async function speak(body: Record<string, unknown>): Promise<MockSpeech> {
  const text = String(body.text);
  const lang = typeof body.lang === 'string' ? body.lang : 'en';
  const speed = typeof body.speed === 'number' ? body.speed : 1;
  const synth = await fake.synthesize({ text, lang, speed, voice: String(body.voiceId) });
  const words: MockWord[] = synth.words.map((w) => ({ t: w.text, s: w.start, e: w.end }));
  const format = (body.format as MockSpeech['format']) ?? 'mp3';
  if (format === 'mp3')
    return { audio: await toMp3(synth.bytes), format, mime: 'audio/mpeg', sampleRate: 44_100, words };
  if (format === 'pcm') return { audio: synth.bytes.slice(44), format, mime: 'audio/pcm', sampleRate: 24_000, words };
  // A streamed WAV: sizes left as placeholders.
  const wav = synth.bytes.slice();
  const view = new DataView(wav.buffer);
  view.setUint32(4, 0xffffffff, true);
  view.setUint32(40, 0xffffffff, true);
  return { audio: wav, format: 'wav', mime: 'audio/wav', sampleRate: 24_000, words };
}

let mock: Awaited<ReturnType<typeof startMock>>;
let sleeps: number[] = [];

beforeAll(async () => {
  mock = await startMock({
    key: KEY,
    tts: speak,
    // The mock "transcribes" by looking the audio up in the fake (as its own tests do), so STT words are real-shaped.
    stt: async (audio) => {
      const t = await fake.transcribe?.({ audio: new Uint8Array(audio), mime: 'audio/wav' });
      return (t?.words ?? []).map((w) => ({ t: w.text, s: w.start, e: w.end }));
    },
  });
});

afterAll(async () => {
  await mock.close();
});

const provider = (extra: Parameters<typeof neurawaves>[0] = {}) =>
  neurawaves({
    apiKey: KEY,
    baseUrl: mock.url,
    voice: 'voice-1',
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    ...extra,
  });

describe('the Neurawaves adapter', () => {
  it('needs a key and refuses to run in a browser', () => {
    const saved = process.env.NEURAWAVES_API_KEY;
    delete process.env.NEURAWAVES_API_KEY;
    try {
      expect(() => neurawaves()).toThrow(expect.objectContaining({ code: 'OMNI_SPEECH_NO_KEY' }));
    } finally {
      if (saved !== undefined) process.env.NEURAWAVES_API_KEY = saved;
    }
    const g = globalThis as Record<string, unknown>;
    g.window = {};
    g.document = {};
    try {
      expect(() => neurawaves({ apiKey: KEY })).toThrow(expect.objectContaining({ code: 'OMNI_SPEECH_BROWSER' }));
    } finally {
      delete g.window;
      delete g.document;
    }
  });

  it('streams MP3 speech with words, sends the key as a header and nothing a browser would', async () => {
    const before = mock.requests.length;
    const p = provider();
    const s = await p.synthesize({ text: 'Every shape starts from a point.', lang: 'en' });
    expect(s.meta).toMatchObject({
      type: 'meta',
      timing: 'exact',
      format: 'mp3',
      mime: 'audio/mpeg',
      sampleRate: 44_100,
    });
    expect(s.words.map((w) => w.text)).toEqual(['Every', 'shape', 'starts', 'from', 'a', 'point.']);
    expect(s.charged).toBe(3);
    const audio = await ffmpegDecoder(s.bytes, s.meta);
    const expected = fakePlan('Every shape starts from a point.').duration;
    expect(Math.abs((audio.channels[0]?.length ?? 0) / audio.sampleRate - expected)).toBeLessThan(0.1);
    const request = mock.requests[before];
    expect(request?.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(request?.headers.origin).toBeUndefined();
    expect(request?.headers.cookie).toBeUndefined();
    expect(request?.headers['sec-fetch-site']).toBeUndefined();
    expect(JSON.parse(request?.body.toString() ?? '{}')).toEqual({
      text: 'Every shape starts from a point.',
      voiceId: 'voice-1',
      model: 'standard',
      lang: 'en',
      wordTiming: true,
      format: 'mp3',
    });
  });

  it('repairs streamed WAV headers and reads raw PCM', async () => {
    const wav = await provider({ format: 'wav' }).synthesize({ text: 'Two dots draw a line.' });
    const view = new DataView(wav.bytes.buffer, wav.bytes.byteOffset);
    expect(view.getUint32(4, true)).toBe(wav.bytes.length - 8);
    expect(view.getUint32(40, true)).toBe(wav.bytes.length - 44);
    expect(decodeWav(wav.bytes).channels[0]?.length).toBe((wav.bytes.length - 44) / 2);
    const pcm = await provider({ format: 'pcm' }).synthesize({ text: 'Two dots draw a line.' });
    const decoded = await ffmpegDecoder(pcm.bytes, pcm.meta);
    expect(decoded.channels[0]?.length).toBe(pcm.bytes.length / 2);
  });

  it('narrates through the API, with cues on the words the API timed', async () => {
    const n = await narrate('Every shape starts from a {show dot}point. {pause 0.3}Two dots draw a {show line}line.', {
      provider: provider(),
      decoder: ffmpegDecoder,
    });
    expect(n.provider).toBe('neurawaves');
    expect(n.requests).toHaveLength(2);
    expect(n.alignment.ratio).toBe(1);
    const starts = n.requests.flatMap((r) => fakePlan(r.text).words.map((w) => r.start + w.start));
    expect(n.cues.map((c) => c.start)).toEqual([starts[5], starts[10]]);
  });

  it('turns error events, cut streams and wrong content types into errors', async () => {
    const p = provider();
    mock.queue({ kind: 'error-after-audio' });
    await expect(p.synthesize({ text: 'hello' })).rejects.toMatchObject({
      code: 'OMNI_SPEECH_STREAM_FAILED',
      details: { kind: 'error-event', code: 'upstream_error' },
    });
    mock.queue({ kind: 'cut' });
    await expect(p.synthesize({ text: 'hello' })).rejects.toMatchObject({ code: 'OMNI_SPEECH_STREAM_CUT' });
    mock.queue({ kind: 'not-sse' });
    await expect(p.synthesize({ text: 'hello' })).rejects.toMatchObject({
      code: 'OMNI_SPEECH_STREAM_FAILED',
      details: { kind: 'protocol' },
    });
  });

  it('maps refusals, retries rate limits after Retry-After, and never retries a bad key', async () => {
    sleeps = [];
    const before = mock.requests.length;
    await expect(
      neurawaves({ apiKey: 'nwk_live_wrong', baseUrl: mock.url, voice: 'v' }).synthesize({ text: 'hi' }),
    ).rejects.toMatchObject({
      code: 'OMNI_SPEECH_REFUSED',
      details: { status: 401, code: 'invalid_api_key' },
    });
    expect(mock.requests.length - before).toBe(1);
    mock.queue({ kind: 'refuse', status: 429, code: 'rate_limited', headers: { 'Retry-After': '2' } });
    const ok = await provider().synthesize({ text: 'hello there' });
    expect(ok.words).toHaveLength(2);
    expect(sleeps).toEqual([2000]);
    mock.queue(
      { kind: 'refuse', status: 429, code: 'rate_limited', headers: { 'Retry-After': '1' } },
      { kind: 'refuse', status: 429, code: 'rate_limited', headers: { 'Retry-After': '1' } },
      { kind: 'refuse', status: 429, code: 'rate_limited', headers: { 'Retry-After': '1' } },
    );
    await expect(provider().synthesize({ text: 'hello' })).rejects.toMatchObject({
      details: { code: 'rate_limited', retryAfter: 1 },
    });
    mock.queue({
      kind: 'refuse',
      status: 429,
      code: 'key_cap_reached',
      extra: { capLeft: 0, resetsAt: '2026-12-01T00:00:00Z' },
    });
    await expect(provider().synthesize({ text: 'hello' })).rejects.toMatchObject({
      details: { code: 'key_cap_reached', capLeft: 0, resetsAt: '2026-12-01T00:00:00Z' },
      hint: expect.stringContaining('resetsAt'),
    });
    await expect(
      neurawaves({ apiKey: KEY, baseUrl: 'http://127.0.0.1:9', voice: 'v', maxRetries: 0 }).synthesize({ text: 'hi' }),
    ).rejects.toMatchObject({ details: { code: 'network_error' } });
    await expect(provider().synthesize({ text: 'x'.repeat(2001) })).rejects.toMatchObject({
      code: 'OMNI_SPEECH_BAD_OPTIONS',
    });
  });

  it('refuses a key without the route scope', async () => {
    const scoped = await startMock({ key: KEY, scopes: ['stt'], tts: speak });
    try {
      await expect(
        neurawaves({ apiKey: KEY, baseUrl: scoped.url, voice: 'v' }).synthesize({ text: 'hi' }),
      ).rejects.toMatchObject({
        details: { status: 403, code: 'insufficient_scope', scope: 'tts' },
      });
    } finally {
      await scoped.close();
    }
  });

  it('transcribes with POST /api/stt (multipart with Content-Length) when timings are off', async () => {
    const n = await narrate('Two points draw a {show line}line.', {
      provider: provider({ format: 'wav' }),
      decoder: ffmpegDecoder,
      wordTiming: false,
    });
    expect(n.timing).toBe('transcribed');
    const stt = mock.requests.filter((r) => r.url === '/api/stt').at(-1);
    expect(stt?.headers['content-length']).toBe(String(stt?.body.length));
    expect(stt?.headers['content-type']).toMatch(/^multipart\/form-data; boundary=omni-/);
    const body = stt?.body.toString('latin1') ?? '';
    expect(body).toContain('name="audio"; filename="speech.wav"');
    expect(body).toContain('name="timestamps"\r\n\r\ntrue');
    expect(body).toContain('name="language"\r\n\r\nen');
    const tts = mock.requests.filter((r) => r.url === '/api/tts').at(-1);
    expect(JSON.parse(tts?.body.toString() ?? '{}').wordTiming).toBe(false);
    expect(n.cues[0]?.start).toBeCloseTo(
      (n.requests[0]?.start as number) + (fakePlan('Two points draw a line.').words[4]?.start as number),
      2,
    );
  });

  it('never prints, logs or leaks the key', async () => {
    const logs: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
        logs.push(args.map(String).join(' '));
      }),
    );
    try {
      const p = provider();
      expect(JSON.stringify(p)).not.toContain(KEY);
      expect(inspect(p, { showHidden: true, depth: 8 })).not.toContain(KEY);
      const errors: unknown[] = [];
      for (const scenario of [
        { kind: 'cut' },
        { kind: 'error-after-audio' },
        { kind: 'refuse', status: 429, code: 'key_cap_reached' },
      ] as const) {
        mock.queue(scenario);
        await p.synthesize({ text: 'hello' }).catch((e: unknown) => errors.push(e));
      }
      await neurawaves({ apiKey: KEY, baseUrl: 'http://127.0.0.1:9', voice: 'v', maxRetries: 0 })
        .synthesize({ text: 'hi' })
        .catch((e: unknown) => errors.push(e));
      expect(errors).toHaveLength(4);
      for (const e of errors) {
        expect(String(e)).not.toContain(KEY);
        expect(JSON.stringify(e)).not.toContain(KEY);
        expect(inspect(e, { depth: 8 })).not.toContain(KEY);
      }
    } finally {
      for (const s of spies) s.mockRestore();
    }
    for (const line of logs) expect(line).not.toContain(KEY);
  });
});
