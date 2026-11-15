/**
 * The fetch-based font source of the browser entry, driven with a fake
 * fetch that serves the committed font files.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TextEngine, textReady } from '../engine.ts';
import { measureText } from '../node-type.ts';
import { FetchFontSource } from './fetch-source.ts';
import { fontLibrary } from './library.ts';
import { FONTS_DIR, nodeFontSource } from './node-source.ts';

const BASE = 'http://127.0.0.1:9/fonts/';

function fakeFetch(tamper?: string) {
  const requested: string[] = [];
  const fetch = async (url: string) => {
    requested.push(url);
    const file = decodeURIComponent(url.slice(BASE.length));
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(readFileSync(join(FONTS_DIR, file)));
    } catch {
      return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
    }
    if (tamper !== undefined && file.includes(tamper)) bytes[100] = (bytes[100] as number) ^ 0xff;
    return { ok: true, status: 200, arrayBuffer: async () => bytes.slice().buffer };
  };
  return { fetch, requested };
}

afterEach(() => fontLibrary.setSource(nodeFontSource));

describe('FetchFontSource', () => {
  it('fetches each face of the asked families once, checks SHA-256, and serves the bytes', async () => {
    const { fetch, requested } = fakeFetch();
    const source = new FetchFontSource({ baseUrl: BASE, fetch });
    const inter = fontLibrary.require('Inter');
    const face = inter.faces[0];
    if (face === undefined) throw new Error('Inter has no faces');
    expect(() => source.read(face)).toThrowError(expect.objectContaining({ code: 'OMNI_TEXT_FONT_NOT_FETCHED' }));
    const report = await Promise.all([source.load(fontLibrary, ['Inter']), source.load(fontLibrary, ['inter'])]);
    expect(report[0]).toMatchObject({ families: ['Inter'], files: inter.faces.length });
    expect(requested).toHaveLength(inter.faces.length);
    expect(source.has(face)).toBe(true);
    expect(source.read(face)).toEqual(nodeFontSource.read(face));
  });

  it('rejects a file whose bytes do not match the manifest, a failed request and an unknown family', async () => {
    const tampered = new FetchFontSource({ baseUrl: BASE, fetch: fakeFetch('caveat').fetch });
    await expect(tampered.load(fontLibrary, ['Caveat'])).rejects.toMatchObject({ code: 'OMNI_TEXT_FONT_LOAD' });
    const missing = new FetchFontSource({ baseUrl: 'http://127.0.0.1:9/nowhere/', fetch: fakeFetch().fetch });
    await expect(missing.load(fontLibrary, ['Caveat'])).rejects.toMatchObject({ code: 'OMNI_TEXT_FONT_LOAD' });
    expect(() => new FetchFontSource({ baseUrl: 'fonts/' })).toThrowError(
      expect.objectContaining({ code: 'OMNI_TEXT_FONT_LOAD' }),
    );
    await expect(tampered.load(fontLibrary, ['Comic Sans'])).rejects.toMatchObject({ code: 'OMNI_TEXT_UNKNOWN_FONT' });
  });

  it('shapes text from fetched bytes exactly as from the committed files', async () => {
    const engine = await textReady();
    const spec = measureText({ text: 'Fetched type', font: 'JetBrains Mono', fallback: [], size: 40 }).data?.spec;
    if (spec === undefined) throw new Error('no paragraph spec');
    const expected = engine.measure(spec);
    // A fresh engine reads the family's bytes from the library's source again.
    fontLibrary.setSource(new FetchFontSource({ baseUrl: BASE, fetch: fakeFetch().fetch }));
    const empty = new TextEngine(engine.ck);
    expect(() => empty.measure(spec)).toThrowError(expect.objectContaining({ code: 'OMNI_TEXT_FONT_NOT_FETCHED' }));
    empty.dispose();
    const source = new FetchFontSource({ baseUrl: BASE, fetch: fakeFetch().fetch });
    await source.load(fontLibrary, ['JetBrains Mono']);
    fontLibrary.setSource(source);
    const fresh = new TextEngine(engine.ck);
    try {
      expect(fresh.measure(spec)).toEqual(expected);
    } finally {
      fresh.dispose();
    }
  });

  it('installs itself through loadFonts() from the browser entry', async () => {
    const { loadFonts, fetchedFonts } = await import('../browser.ts');
    const report = await loadFonts({ baseUrl: BASE, fetch: fakeFetch().fetch, families: ['Caveat'] });
    expect(report).toMatchObject({ families: ['Caveat'], files: 1 });
    expect(fetchedFonts()?.baseUrl).toBe(BASE);
    const face = fontLibrary.require('Caveat').faces[0];
    if (face === undefined) throw new Error('Caveat has no faces');
    expect(fontLibrary.bytes(face)).toEqual(nodeFontSource.read(face));
  });
});
