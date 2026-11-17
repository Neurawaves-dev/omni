/** Render metadata in D1 and files in R2, on the local runtime. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LocalStudio } from '../scripts/local-runtime.ts';
import { downloadName, parseRange } from '../src/renders/routes.ts';
import { type Client, signedIn, start } from './client.ts';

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

  it("lists only the signed-in user's renders for ?mine=1, even for the owner", async () => {
    const judge = await signedIn(studio, 'l1');
    const owner = await signedIn(studio, 'boss2', { role: 'owner' });
    const theirs = await saved(judge.client, 'Theirs');
    const mine = await saved(owner.client, 'Boss');
    const everything = ids(await owner.client.request('GET', '/api/renders'));
    expect(await everything).toEqual(expect.arrayContaining([theirs, mine]));
    expect(await ids(owner.client.request('GET', '/api/renders?mine=1'))).toEqual([mine]);
    expect(await ids(judge.client.request('GET', '/api/renders?mine=1'))).toEqual([theirs]);
  });

  it("deletes the user's own render: the file, the row, and nothing else", async () => {
    const { client, id: userId } = await signedIn(studio, 'd1');
    const id = await saved(client, 'Gone soon');
    const bucket = await studio.mf.getR2Bucket('RENDERS');
    const key = `renders/${userId}/${id}`;
    expect(await bucket.head(key)).not.toBeNull();
    const spent = await (await client.request('GET', '/api/budget')).json();
    const res = await client.request('DELETE', `/api/renders/${id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, id });
    expect(await bucket.head(key)).toBeNull();
    expect((await client.request('GET', `/api/renders/${id}`)).status).toBe(404);
    expect((await client.request('GET', `/api/renders/${id}/content`)).status).toBe(404);
    expect(await ids(client.request('GET', '/api/renders?mine=1'))).toEqual([]);
    // Deleting twice is a render that is not there.
    expect((await client.request('DELETE', `/api/renders/${id}`)).status).toBe(404);
    // The budget ledger is not touched by a render being removed.
    expect(await (await client.request('GET', '/api/budget')).json()).toEqual(spent);
  });

  it('deletes a render whose file never arrived', async () => {
    const { client } = await signedIn(studio, 'd2');
    const created = await client.request('POST', '/api/renders', {
      title: 'Half made',
      contentType: 'video/mp4',
      bytes: 10,
    });
    const { id } = (await created.json()) as { id: string };
    expect((await client.request('DELETE', `/api/renders/${id}`)).status).toBe(200);
    expect((await client.request('GET', `/api/renders/${id}`)).status).toBe(404);
  });

  it("makes another user's render look missing, and leaves it alone", async () => {
    const a = await signedIn(studio, 'd3');
    const b = await signedIn(studio, 'd4');
    const owner = await signedIn(studio, 'boss3', { role: 'owner' });
    const id = await saved(a.client, 'Not yours');
    const missing = await b.client.request('DELETE', `/api/renders/${'0'.repeat(32)}`);
    for (const who of [b, owner]) {
      const res = await who.client.request('DELETE', `/api/renders/${id}`);
      expect(res.status).toBe(404);
      // The same answer, word for word, as for an id that does not exist: nothing says the render is there.
      expect(await res.text()).toBe(await missing.clone().text());
    }
    expect((await b.client.request('DELETE', '/api/renders/not-an-id')).status).toBe(404);
    expect((await a.client.request('GET', `/api/renders/${id}/content`)).status).toBe(200);
    expect(await ids(a.client.request('GET', '/api/renders?mine=1'))).toEqual([id]);
    expect((await b.client.request('GET', `/api/renders/${id}`)).status).toBe(404);
  });

  it('needs a session, and a CSRF token and origin from this studio, to delete', async () => {
    const { client } = await signedIn(studio, 'd5');
    const id = await saved(client, 'Protected');
    expect((await studio.fetch(`/api/renders/${id}`, { method: 'DELETE' })).status).toBe(401);
    const noToken = await client.request('DELETE', `/api/renders/${id}`, undefined, { 'x-csrf-token': '' });
    expect(noToken.status).toBe(403);
    expect(((await noToken.json()) as { error: { code: string } }).error.code).toBe('OMNI_STUDIO_CSRF');
    expect((await client.request('DELETE', `/api/renders/${id}`, undefined, { 'x-csrf-token': 'wrong' })).status).toBe(
      403,
    );
    const elsewhere = await client.request('DELETE', `/api/renders/${id}`, undefined, {
      origin: 'https://evil.example',
    });
    expect(elsewhere.status).toBe(403);
    expect((await client.request('GET', `/api/renders/${id}/content`)).status).toBe(200);
  });

  it('serves a file inline by default and as a named download with ?download=1', async () => {
    const { client } = await signedIn(studio, 'd6');
    const id = await saved(client, 'Anchored timing in clay!');
    const inline = await client.request('GET', `/api/renders/${id}/content`);
    expect(inline.headers.get('content-disposition')).toBe('inline; filename="anchored-timing-in-clay.mp4"');
    await inline.arrayBuffer();
    const attached = await client.request('GET', `/api/renders/${id}/content?download=1`);
    expect(attached.headers.get('content-disposition')).toBe('attachment; filename="anchored-timing-in-clay.mp4"');
    await attached.arrayBuffer();
  });

  it('names downloads from the title, in plain letters', () => {
    expect(downloadName('Theme gallery in noir', 'video/mp4')).toBe('theme-gallery-in-noir.mp4');
    expect(downloadName('  Ünïcode — "quotes" \\ slash  ', 'image/png')).toBe('unicode-quotes-slash.png');
    expect(downloadName('!!!', 'audio/wav')).toBe('render.wav');
    expect(downloadName('x'.repeat(200), 'video/webm').length).toBe(85);
  });
});

/** Create a 12-byte MP4 render for a client and upload it; returns its id. */
async function saved(client: Client, title: string): Promise<string> {
  const created = await client.request('POST', '/api/renders', { title, contentType: 'video/mp4', bytes: 12 });
  const { id } = (await created.json()) as { id: string };
  const put = await client.request('PUT', `/api/renders/${id}/content`, new Uint8Array(12), {
    'content-type': 'video/mp4',
  });
  expect(put.status).toBe(200);
  return id;
}

const ids = async (res: Response | Promise<Response>): Promise<string[]> =>
  ((await (await res).json()) as { renders: { id: string }[] }).renders.map((r) => r.id);
