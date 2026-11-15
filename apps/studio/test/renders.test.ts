/** Render metadata in D1 and files in R2, on the local runtime. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LocalStudio } from '../scripts/local-runtime.ts';
import { parseRange } from '../src/renders/routes.ts';
import { signedIn, start } from './client.ts';

let studio: LocalStudio;
beforeAll(async () => {
  studio = await start({ vars: { STUDIO_RENDER_MAX_MB: '0.001' } });
});
afterAll(() => studio.dispose());

const bytes = Uint8Array.from({ length: 600 }, (_, i) => i % 251);

describe('renders', () => {
  it('creates, uploads, lists and downloads a render, with byte ranges', async () => {
    const { client } = await signedIn(studio, 'r1');
    const created = await client.request('POST', '/api/renders', {
      title: 'Triangle',
      contentType: 'video/mp4',
      bytes: bytes.length,
      width: 1920,
      height: 1080,
      fps: 30,
      duration: 4,
    });
    expect(created.status).toBe(201);
    const meta = (await created.json()) as { id: string; status: string; upload: string; content: string };
    expect(meta.status).toBe('pending');
    expect((await client.request('GET', meta.content)).status).toBe(404);
    const put = await client.request('PUT', meta.upload, bytes, { 'content-type': 'video/mp4' });
    expect(put.status).toBe(200);
    expect(((await put.json()) as { status: string }).status).toBe('ready');
    const list = (await (await client.request('GET', '/api/renders')).json()) as {
      renders: { id: string; width: number }[];
    };
    expect(list.renders).toEqual([expect.objectContaining({ id: meta.id, width: 1920 })]);
    const full = await client.request('GET', meta.content);
    expect(full.status).toBe(200);
    expect(full.headers.get('content-type')).toBe('video/mp4');
    expect(new Uint8Array(await full.arrayBuffer())).toEqual(bytes);
    const part = await client.request('GET', meta.content, undefined, { range: 'bytes=100-199' });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 100-199/600');
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes.slice(100, 200));
    const tail = await client.request('GET', meta.content, undefined, { range: 'bytes=-50' });
    expect(new Uint8Array(await tail.arrayBuffer())).toEqual(bytes.slice(550));
    expect((await client.request('GET', meta.content, undefined, { range: 'bytes=700-' })).status).toBe(416);
  });

  it('keeps renders private to their user, and the owner sees all', async () => {
    const a = await signedIn(studio, 'r2');
    const b = await signedIn(studio, 'r3');
    const owner = await signedIn(studio, 'boss', { role: 'owner' });
    const meta = (await (
      await a.client.request('POST', '/api/renders', { title: 'Mine', contentType: 'image/png', bytes: 10 })
    ).json()) as { id: string };
    expect((await b.client.request('GET', `/api/renders/${meta.id}`)).status).toBe(404);
    expect(
      (
        await b.client.request('PUT', `/api/renders/${meta.id}/content`, new Uint8Array(10), {
          'content-type': 'image/png',
        })
      ).status,
    ).toBe(404);
    expect((await owner.client.request('GET', `/api/renders/${meta.id}`)).status).toBe(200);
    expect((await studio.fetch(`/api/renders/${meta.id}`)).status).toBe(401);
  });

  it('checks the metadata, the content type, the length and the size cap', async () => {
    const { client } = await signedIn(studio, 'r4');
    const bad = await client.request('POST', '/api/renders', { title: '', contentType: 'text/html', bytes: -1 });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { details: { issues: string[] } } }).error.details.issues).toHaveLength(3);
    expect(
      (await client.request('POST', '/api/renders', { title: 'Big', contentType: 'video/mp4', bytes: 5000 })).status,
    ).toBe(413);
    const meta = (await (
      await client.request('POST', '/api/renders', { title: 'Small', contentType: 'audio/wav', bytes: 20 })
    ).json()) as { id: string };
    expect(
      (
        await client.request('PUT', `/api/renders/${meta.id}/content`, new Uint8Array(20), {
          'content-type': 'video/mp4',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await client.request('PUT', `/api/renders/${meta.id}/content`, new Uint8Array(19), {
          'content-type': 'audio/wav',
        })
      ).status,
    ).toBe(400);
  });

  it('parses single byte ranges', () => {
    expect(parseRange(null, 10)).toBeNull();
    expect(parseRange('bytes=0-', 10)).toEqual({ offset: 0, length: 10 });
    expect(parseRange('bytes=2-4', 10)).toEqual({ offset: 2, length: 3 });
    expect(parseRange('bytes=5-100', 10)).toEqual({ offset: 5, length: 5 });
    expect(parseRange('bytes=-3', 10)).toEqual({ offset: 7, length: 3 });
    expect(parseRange('bytes=4-2', 10)).toBe('invalid');
    expect(parseRange('bytes=0-1,4-5', 10)).toBe('invalid');
    expect(parseRange('items=0-1', 10)).toBe('invalid');
  });
});
