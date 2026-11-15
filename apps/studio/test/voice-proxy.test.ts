/** The voice proxy on the local runtime: T21's speech handler over the Neurawaves adapter, against a fake voice API. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAKE_VOICE_KEY, type LocalStudio } from '../scripts/local-runtime.ts';
import { type Client, signedIn, start } from './client.ts';

let studio: LocalStudio;
beforeAll(async () => {
  studio = await start({ vars: { STUDIO_TRANSCRIBE_PER_MINUTE: '3', STUDIO_TRANSCRIBE_MAX_BYTES: '50000' } });
});
afterAll(() => studio.dispose());

type Row = {
  kind: string;
  detail: string;
  status: string;
  reserved_micros: number;
  actual_micros: number | null;
  charge_micros: number;
};
const rows = (userId: string) =>
  studio.db
    .prepare('SELECT * FROM budget_ledger WHERE user_id = ?1 ORDER BY created_at')
    .bind(userId)
    .all<Row>()
    .then((r) => r.results);
const speak = (client: Client, body: Record<string, unknown>) => client.request('POST', '/api/voice/speech', body);

function events(text: string): { event: string; data: Record<string, unknown> }[] {
  return text
    .split('\n\n')
    .filter((b) => b.trim() !== '')
    .map((block) => {
      const event = /^event: (.*)$/m.exec(block)?.[1] ?? 'message';
      const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? '{}') as Record<string, unknown>;
      return { event, data };
    });
}

function wav(seconds: number): Uint8Array {
  const rate = 8000;
  const samples = Math.round(seconds * rate);
  const b = new Uint8Array(44 + samples * 2);
  const v = new DataView(b.buffer);
  const tag = (at: number, s: string) => {
    for (let i = 0; i < 4; i++) b[at + i] = s.charCodeAt(i);
  };
  tag(0, 'RIFF');
  v.setUint32(4, 36 + samples * 2, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, 'data');
  v.setUint32(40, samples * 2, true);
  return b;
}

describe('speech', () => {
  it('streams speech from the voice API with the Worker secret, no browser headers, and charges by bytes', async () => {
    const { client, id } = await signedIn(studio, 'v1');
    const res = await speak(client, { text: 'Every shape starts from a point.', lang: 'en' });
    expect(res.status).toBe(200);
    const got = events(await res.text());
    expect(got.map((e) => e.event)).toEqual(['meta', 'audio', 'words', 'done']);
    expect(got[1]?.data).toMatchObject({ seq: 0, mime: 'audio/wav' });
    const upstream = studio.voice.requests.at(-1);
    expect(upstream?.path).toBe('/api/tts');
    expect(upstream?.headers.authorization).toBe(`Bearer ${FAKE_VOICE_KEY}`);
    for (const h of ['origin', 'cookie', 'sec-fetch-site', 'x-csrf-token'])
      expect(upstream?.headers[h]).toBeUndefined();
    const sent = JSON.parse(new TextDecoder().decode(upstream?.body)) as Record<string, unknown>;
    expect(sent).toMatchObject({ voiceId: 'test-voice', format: 'wav', model: 'standard', wordTiming: true });
    // 32 bytes at $15 per million bytes.
    expect(await rows(id)).toEqual([
      expect.objectContaining({ kind: 'speech', status: 'settled', actual_micros: 480, charge_micros: 480 }),
    ]);
  });

  it('blocks text the guard refuses before the voice API or the ledger sees it', async () => {
    const { client, id } = await signedIn(studio, 'v2');
    const before = studio.voice.requests.length;
    const blocked = await speak(client, { text: ['f', 'u', 'c', 'k'].join('') + ' this' });
    expect(blocked.status).toBe(400);
    expect(studio.voice.requests.length).toBe(before);
    expect(await rows(id)).toEqual([]);
  });

  it('charges nothing for a refusal or an error event, and the reservation for a cut stream', async () => {
    const { client, id } = await signedIn(studio, 'v3');
    studio.voice.next.push('refuse', 'error-event', 'cut');
    expect((await speak(client, { text: 'one two' })).status).toBe(402);
    const failed = events(await (await speak(client, { text: 'three four' })).text());
    expect(failed.at(-1)?.event).toBe('error');
    const cut = events(await (await speak(client, { text: 'five six' })).text());
    expect(cut.at(-1)?.event).toBe('error');
    const [refused, errored, broken] = await rows(id);
    expect(refused).toMatchObject({ status: 'settled', charge_micros: 0 });
    expect(errored).toMatchObject({ status: 'settled', charge_micros: 0 });
    expect(broken?.charge_micros).toBe(broken?.reserved_micros);
    expect(broken?.charge_micros).toBeGreaterThan(0);
  });

  it('refuses speech over the user limit before the voice API is called', async () => {
    const { client } = await signedIn(studio, 'v4', { capUsd: 0.0001 });
    const before = studio.voice.requests.length;
    const res = await speak(client, { text: 'x'.repeat(200) });
    expect(res.status).toBe(402);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('OMNI_STUDIO_BUDGET');
    expect(studio.voice.requests.length).toBe(before);
  });

  it('needs a session and the CSRF token', async () => {
    expect((await studio.fetch('/api/voice/speech', { method: 'POST', body: '{}' })).status).toBe(401);
    const { client } = await signedIn(studio, 'v5');
    expect((await client.request('POST', '/api/voice/speech', { text: 'hi' }, { 'x-csrf-token': 'nope' })).status).toBe(
      403,
    );
  });
});

describe('transcribe', () => {
  it('transcribes, reserves by the WAV length and settles by the reported duration', async () => {
    const { client, id } = await signedIn(studio, 't1');
    const res = await client.request('POST', '/api/voice/transcribe?lang=en', wav(2.5), {
      'content-type': 'audio/wav',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ text: 'hello there', words: [{ text: 'hello' }, { text: 'there' }] });
    expect(studio.voice.requests.at(-1)?.path).toBe('/api/stt');
    // Reserved 3 started seconds, settled at the 1.5 s the API reported (2 started seconds) at $0.0001 a second.
    expect(await rows(id)).toEqual([
      expect.objectContaining({ kind: 'transcribe', reserved_micros: 300, actual_micros: 200 }),
    ]);
  });

  it('refuses an upload over the size cap with 413, declared or streamed', async () => {
    const { client } = await signedIn(studio, 't2');
    const before = studio.voice.requests.length;
    const big = await client.request('POST', '/api/voice/transcribe', new Uint8Array(60_000), {
      'content-type': 'audio/wav',
    });
    expect(big.status).toBe(413);
    expect(((await big.json()) as { error: { code: string; details: { limitBytes: number } } }).error).toMatchObject({
      code: 'OMNI_STUDIO_TOO_LARGE',
      details: { limitBytes: 50_000 },
    });
    expect(studio.voice.requests.length).toBe(before);
  });

  it('rate-limits uploads per user', async () => {
    const { client } = await signedIn(studio, 't3');
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      statuses.push(
        (await client.request('POST', '/api/voice/transcribe', wav(0.5), { 'content-type': 'audio/wav' })).status,
      );
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
    const other = await signedIn(studio, 't4');
    expect(
      (await other.client.request('POST', '/api/voice/transcribe', wav(0.5), { 'content-type': 'audio/wav' })).status,
    ).toBe(200);
  });
});

describe('configuration', () => {
  it('answers 503 when the voice key is not set', async () => {
    const bare = await start({ vars: { NEURAWAVES_API_KEY: '' } });
    try {
      const { client } = await signedIn(bare, 'n1');
      const res = await client.request('POST', '/api/voice/speech', { text: 'hello' });
      expect(res.status).toBe(503);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('OMNI_STUDIO_NOT_CONFIGURED');
    } finally {
      await bare.dispose();
    }
  });
});
