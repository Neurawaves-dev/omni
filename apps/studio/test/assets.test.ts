/** The browser app as static assets: page routes, hashed files, the CSP, caching and the paths that must stay closed. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LocalStudio } from '../scripts/local-runtime.ts';
import { start } from './client.ts';

let studio: LocalStudio;
beforeAll(async () => {
  studio = await start();
});
afterAll(() => studio.dispose());

const PAGES = ['/', '/live', '/studio', '/library', '/themes'];
const BUILT_INS = [
  'terminal',
  'clay',
  'swiss',
  'blueprint',
  'chalk',
  'noir',
  'newsroom',
  'playful',
  'scientific',
  'paper',
];

describe('static assets', () => {
  it('serves the app shell at every page route, with a strict CSP and no cache', async () => {
    const shell = await (await studio.fetch('/')).text();
    for (const path of PAGES) {
      const response = await studio.fetch(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get('content-type'), path).toContain('text/html');
      expect(response.headers.get('cache-control'), path).toBe('no-cache');
      expect(response.headers.get('x-content-type-options'), path).toBe('nosniff');
      expect(response.headers.get('x-frame-options'), path).toBe('DENY');
      const csp = response.headers.get('content-security-policy') ?? '';
      expect(csp, path).toContain("script-src 'self' 'wasm-unsafe-eval'");
      expect(csp, path).toContain("frame-ancestors 'none'");
      expect(csp, path).not.toContain('unsafe-inline');
      expect(await response.text(), path).toBe(shell);
    }
  });

  it('has no inline script or style in the page, so the CSP can stay strict', async () => {
    const html = await (await studio.fetch('/')).text();
    expect(html).toContain('<div id="app">');
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)/i);
    expect(html).not.toMatch(/<style|\sstyle=|\sonclick=/i);
  });

  it('serves every file the page names, hashed ones cached for good', async () => {
    const html = await (await studio.fetch('/')).text();
    const files = [...html.matchAll(/(?:href|src)="(\/[^"]+)"/g)].map((m) => m[1] as string);
    expect(files.filter((f) => f.startsWith('/assets/')).length).toBeGreaterThanOrEqual(3);
    for (const file of files) {
      const response = await studio.fetch(file);
      expect(response.status, file).toBe(200);
      expect(response.headers.get('content-security-policy'), file).toContain("default-src 'none'");
      expect(response.headers.get('cache-control'), file).toBe(
        file.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
      await response.arrayBuffer();
    }
    const script = await studio.fetch(files.find((f) => f.endsWith('.js') && f.includes('main-')) as string);
    expect(script.headers.get('content-type')).toContain('javascript');
  });

  it('serves the fonts, CanvasKit and the voice tap as same-origin files', async () => {
    const wasm = await studio.fetch('/canvaskit/canvaskit.wasm');
    expect(wasm.status).toBe(200);
    expect(wasm.headers.get('content-type')).toBe('application/wasm');
    expect((await wasm.arrayBuffer()).byteLength).toBeGreaterThan(1_000_000);
    const font = await studio.fetch('/fonts/inter/Inter-VF.ttf');
    expect(font.status).toBe(200);
    expect((await font.arrayBuffer()).byteLength).toBeGreaterThan(100_000);
    const license = await studio.fetch('/fonts/inter/OFL.txt');
    expect(license.status).toBe(200);
    await license.arrayBuffer();
    const tap = await studio.fetch('/ptt-tap.js');
    expect(tap.status).toBe(200);
    expect(await tap.text()).toContain('registerProcessor');
  });

  it('serves the example scenes and the gallery stills the studio canvas and the Themes page open', async () => {
    for (const id of ['anchors', 'shapes', 'layout', 'layout-vertical']) {
      const scene = await studio.fetch(`/scenes/json/${id}.json`);
      expect(scene.status, id).toBe(200);
      expect(scene.headers.get('content-type'), id).toContain('json');
      expect(((await scene.json()) as { id: string }).id, id).toBeTruthy();
    }
    // The image a JSON scene names, at the relative path the scene writes it.
    const tile = await studio.fetch('/scenes/spine/assets/tile.png');
    expect(tile.status).toBe(200);
    expect(tile.headers.get('content-type')).toBe('image/png');
    await tile.arrayBuffer();
    for (const id of BUILT_INS) {
      const still = await studio.fetch(`/gallery/themes/${id}.png`);
      expect(still.status, id).toBe(200);
      expect(still.headers.get('content-type'), id).toBe('image/png');
      expect(still.headers.get('content-security-policy'), id).toContain("default-src 'none'");
      expect((await still.arrayBuffer()).byteLength, id).toBeGreaterThan(10_000);
    }
  });

  it('answers HEAD for a page, and refuses other methods on static paths', async () => {
    const head = await studio.fetch('/live', { method: 'HEAD' });
    expect(head.status).toBe(200);
    const post = await studio.fetch('/live', { method: 'POST', body: '{}' });
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET, HEAD');
  });

  it('keeps missing files and the API closed with a JSON 404, and opens the app for a path someone typed', async () => {
    for (const path of ['/assets/missing.js', '/index.html', '/favicon.ico', '/scenes/json/none.json']) {
      const response = await studio.fetch(path);
      expect(response.status, path).toBe(404);
      expect(response.headers.get('content-type'), path).toContain('json');
      const body = (await response.json()) as { error: { code: string } };
      expect(body.error.code, path).toBe('OMNI_STUDIO_NOT_FOUND');
    }
    const api = await studio.fetch('/api/nope');
    expect(api.status).toBe(404);
    expect(api.headers.get('content-type')).toContain('json');
    expect(((await api.json()) as { error: { code: string } }).error.code).toBe('OMNI_STUDIO_NOT_FOUND');
    // F14: an unknown page route answers with the app shell (status 404, so a link checker still sees a miss).
    const shell = await (await studio.fetch('/')).text();
    for (const path of ['/nope', '/live/extra', '/live/', '/apix']) {
      const response = await studio.fetch(path);
      expect(response.status, path).toBe(404);
      expect(response.headers.get('content-type'), path).toContain('text/html');
      expect(response.headers.get('cache-control'), path).toBe('no-cache');
      expect(response.headers.get('content-security-policy'), path).toContain("script-src 'self' 'wasm-unsafe-eval'");
      expect(await response.text(), path).toBe(shell);
    }
    const post = await studio.fetch('/nope', { method: 'POST', body: '{}' });
    expect(post.status).toBe(405);
  });

  it('adds the hosted engine room origins to the CSP for pages and files', async () => {
    const hosted = await start({
      vars: { STUDIO_ENGINE_CONNECT_SRC: 'wss://room.engine.test https://room.engine.test' },
    });
    try {
      const response = await hosted.fetch('/live');
      expect(response.headers.get('content-security-policy')).toContain(
        "connect-src 'self' wss://room.engine.test https://room.engine.test;",
      );
    } finally {
      await hosted.dispose();
    }
  });
});
