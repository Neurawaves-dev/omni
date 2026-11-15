import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkAsyncProperty } from '../../test/property.ts';
import { collectStream, joinAudio, repairWav } from './collect.ts';
import { decodeBase64, neurawavesEvents, refusedError } from './neurawaves-events.ts';
import { parseSse, type SseEvent } from './sse.ts';
import type { SpeechEvent } from './types.ts';

const enc = new TextEncoder();

async function* chunks(text: string, sizes: readonly number[]): AsyncGenerator<Uint8Array> {
  const bytes = enc.encode(text);
  let at = 0;
  let k = 0;
  while (at < bytes.length) {
    const size = Math.max(1, sizes[k++ % Math.max(1, sizes.length)] ?? 1);
    yield bytes.subarray(at, at + size);
    at += size;
  }
}

async function all<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

async function* from(events: SseEvent[]): AsyncGenerator<SseEvent> {
  yield* events;
}

const ev = (event: string, data: unknown): SseEvent => ({ event, data: JSON.stringify(data) });
const meta = ev('meta', {
  id: 'tts_1',
  model: 'standard',
  bytes: 5,
  timing: 'exact',
  format: 'mp3',
  mime: 'audio/mpeg',
  sampleRate: 44100,
});
const b64 = (bytes: number[]) => Buffer.from(bytes).toString('base64');

describe('the event-stream parser', () => {
  it('reads events, comments, multi-line data and every line ending', async () => {
    const text =
      '\uFEFF: hello\r\nevent: meta\r\ndata: {"a":1}\r\n\r\nevent: words\rdata: x\rdata: y\r\rid: 7\ndata: z\n\ndata: tail';
    expect(await all(parseSse(chunks(text, [1000])))).toEqual([
      { event: 'meta', data: '{"a":1}' },
      { event: 'words', data: 'x\ny' },
      { event: 'message', data: 'z', id: '7' },
      { event: 'message', data: 'tail', id: '7' },
    ]);
  });

  it('gives the same events however the bytes are split, UTF-8 sequences included', async () => {
    const text = 'event: words\ndata: {"words":[{"t":"مرحبا 😀","s":0,"e":0.4}]}\n\nevent: done\r\ndata: {}\r\n\r\n';
    const whole = await all(parseSse(chunks(text, [10_000])));
    await checkAsyncProperty(
      fc.asyncProperty(fc.array(fc.integer({ min: 1, max: 9 }), { minLength: 1, maxLength: 20 }), async (sizes) => {
        expect(await all(parseSse(chunks(text, sizes)))).toEqual(whole);
      }),
    );
  });
});

describe('the Neurawaves event mapping', () => {
  it('maps meta, audio in seq order, words and done', async () => {
    const out: SpeechEvent[] = await all(
      neurawavesEvents(
        from([
          meta,
          ev('audio', { seq: 1, mime: 'audio/mpeg', b64: b64([3, 4]) }),
          ev('words', { words: [{ t: 'Hi', s: 0, e: 0.3 }] }),
          ev('audio', { seq: 0, mime: 'audio/mpeg', b64: b64([1, 2]) }),
          ev('ping', {}),
          ev('done', { durationMs: 300, charged: 2 }),
        ]),
      ),
    );
    expect(out.map((e) => e.type)).toEqual(['meta', 'words', 'audio', 'audio', 'done']);
    const collected = await collectStream(
      neurawavesEvents(
        from([meta, ev('audio', { seq: 0, mime: 'audio/mpeg', b64: b64([9]) }), ev('done', { charged: 1 })]),
      ),
    );
    expect([...collected.bytes]).toEqual([9]);
    expect(collected.charged).toBe(1);
  });

  it('raises the contract errors', async () => {
    await expect(all(neurawavesEvents(from([ev('audio', { seq: 0, b64: '' })])))).rejects.toMatchObject({
      code: 'OMNI_SPEECH_STREAM_FAILED',
    });
    await expect(all(neurawavesEvents(from([meta, meta])))).rejects.toThrow(/second meta/);
    await expect(all(neurawavesEvents(from([meta, { event: 'words', data: 'not json' }])))).rejects.toThrow(
      /not a JSON/,
    );
    await expect(
      all(neurawavesEvents(from([meta, ev('audio', { seq: 1, b64: 'AA==' }), ev('done', {})]))),
    ).rejects.toMatchObject({
      code: 'OMNI_SPEECH_STREAM_CUT',
    });
    await expect(all(neurawavesEvents(from([meta, ev('audio', { seq: 0, b64: 'AA==' })])))).rejects.toMatchObject({
      code: 'OMNI_SPEECH_STREAM_CUT',
    });
    await expect(
      all(neurawavesEvents(from([meta, ev('error', { code: 'upstream_error', message: 'x' })]))),
    ).rejects.toMatchObject({
      code: 'OMNI_SPEECH_STREAM_FAILED',
      details: { kind: 'error-event', code: 'upstream_error' },
    });
  });

  it('decodes base64, joins chunks, repairs WAV sizes and maps refusals', () => {
    expect([...(decodeBase64('AQID') ?? [])]).toEqual([1, 2, 3]);
    expect([...(decodeBase64('AQI') ?? [])]).toEqual([1, 2]);
    expect(decodeBase64('*bad*')).toBeNull();
    expect(() => joinAudio([{ type: 'audio', seq: 1, mime: '', bytes: new Uint8Array(1) }])).toThrow(/chunk 0/);
    const wav = new Uint8Array(48);
    wav.set(enc.encode('RIFF'), 0);
    wav.set(enc.encode('WAVEfmt '), 8);
    new DataView(wav.buffer).setUint32(16, 16, true);
    wav.set(enc.encode('data'), 36);
    new DataView(wav.buffer).setUint32(40, 0xffffffff, true);
    repairWav(wav);
    expect(new DataView(wav.buffer).getUint32(4, true)).toBe(40);
    expect(new DataView(wav.buffer).getUint32(40, true)).toBe(4);
    const refused = refusedError(
      429,
      { error: { code: 'credits_exhausted', message: 'No credits.', creditsLeft: 0 } },
      { retryAfter: '30' },
    );
    expect(refused).toMatchObject({
      code: 'OMNI_SPEECH_REFUSED',
      details: { status: 429, code: 'credits_exhausted', creditsLeft: 0, retryAfter: 30 },
    });
    expect(refusedError(502, 'gateway', {}).details).toMatchObject({ code: 'http_502' });
  });
});
