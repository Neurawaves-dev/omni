import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveMount, type StaticServer, serveStatic } from './server.ts';
import { compareRgba } from './ssim.ts';

let root: string;
let server: StaticServer;

beforeAll(async () => {
  root = mkdtempSync(join(process.env.KIROCREW_SCRATCH ?? tmpdir(), 'parity-server-'));
  mkdirSync(join(root, 'site/sub'), { recursive: true });
  mkdirSync(join(root, 'secret'), { recursive: true });
  writeFileSync(join(root, 'site/index.html'), '<p>hi</p>');
  writeFileSync(join(root, 'site/sub/a.wasm'), new Uint8Array([0, 97, 115, 109]));
  writeFileSync(join(root, 'secret/key.txt'), 'nope');
  server = await serveStatic([
    { prefix: '/', dir: join(root, 'site') },
    { prefix: '/w/', dir: join(root, 'site/sub') },
  ]);
});

afterAll(async () => {
  await server.close();
  rmSync(root, { recursive: true, force: true });
});

describe('static server', () => {
  it('listens on 127.0.0.1 only', () => {
    expect(server.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it('serves files with their types, isolation headers and no caching', async () => {
    const page = await fetch(`${server.origin}/`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(page.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(page.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
    expect(page.headers.get('cache-control')).toBe('no-store');
    expect(await page.text()).toBe('<p>hi</p>');
    const wasm = await fetch(`${server.origin}/w/a.wasm`);
    expect(wasm.headers.get('content-type')).toBe('application/wasm');
    expect(new Uint8Array(await wasm.arrayBuffer())).toEqual(new Uint8Array([0, 97, 115, 109]));
  });

  it('refuses paths that escape their mount, other methods and missing files', async () => {
    for (const path of ['/../secret/key.txt', '/%2e%2e/secret/key.txt', '/sub/..%2f..%2fsecret/key.txt', '/missing']) {
      const res = await fetch(`${server.origin}${path}`);
      expect(res.status, path).toBe(404);
    }
    expect((await fetch(`${server.origin}/`, { method: 'POST' })).status).toBe(405);
    expect(resolveMount([{ prefix: '/', dir: '/srv' }], '/a/../../etc/passwd')).toBeNull();
    expect(resolveMount([{ prefix: '/', dir: '/srv' }], '/a%00')).toBeNull();
    expect(resolveMount([{ prefix: '/x/', dir: '/srv' }], '/y/a')).toBeNull();
    expect(resolveMount([{ prefix: '/x', dir: '/srv' }], '/x/a?q=1')).toBe('/srv/a');
    expect(server.requests.some((r) => r.status === 404)).toBe(true);
  });
});

describe('compareRgba', () => {
  it('reports identity, differing pixels, the largest and mean differences, and SSIM', () => {
    const a = new Uint8Array(16 * 16 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 37) % 256));
    expect(compareRgba(a, a.slice(), 16, 16)).toEqual({
      ssim: 1,
      identical: true,
      differingPixels: 0,
      maxDiff: 0,
      meanAbsDiff: 0,
    });
    const b = a.slice();
    b[0] = (b[0] as number) ^ 0x10;
    b[40] = (b[40] as number) ^ 0x01;
    const c = compareRgba(a, b, 16, 16);
    expect(c.identical).toBe(false);
    expect(c.differingPixels).toBe(2);
    expect(c.maxDiff).toBe(16);
    expect(c.meanAbsDiff).toBeCloseTo(17 / a.length, 12);
    expect(c.ssim).toBeLessThan(1);
    expect(c.ssim).toBeGreaterThan(0.99);
    expect(() => compareRgba(a, a, 8, 8)).toThrow();
  });
});
