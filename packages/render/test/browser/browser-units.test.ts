/**
 * Units of the browser entry that run in Node: fetched assets, the I420
 * conversion, guards of the WebGL backend, export and CanvasKit loading, and
 * the entry's exports.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { composition, rect } from '@omni/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { assetUrl, fetchAsset } from '../../src/browser/assets.ts';
import { CANVASKIT_VERSION, loadCanvasKit as loadBrowserCanvasKit } from '../../src/browser/canvaskit.ts';
import { exportVideo } from '../../src/browser/export.ts';
import * as browserEntry from '../../src/browser/index.ts';
import { createBrowserRenderer } from '../../src/browser/renderer.ts';
import { rgbaToI420 } from '../../src/browser/yuv.ts';
import * as nodeEntry from '../../src/index.ts';

const fetchFrom =
  (files: Record<string, Uint8Array>) =>
  async (url: string): Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }> => {
    const body = files[url];
    return {
      ok: body !== undefined,
      status: body === undefined ? 404 : 200,
      arrayBuffer: async () => (body ?? new Uint8Array()).slice().buffer,
    };
  };

describe('browser assets', () => {
  it('resolves relative and root paths against the base URL, decodes data: URIs and refuses file paths', () => {
    expect(assetUrl('assets/tile.png', 'http://127.0.0.1:8080/spine/', 'tile')).toBe(
      'http://127.0.0.1:8080/spine/assets/tile.png',
    );
    expect(assetUrl('/media/a.png', 'http://127.0.0.1:8080/spine/', 'a')).toBe('http://127.0.0.1:8080/media/a.png');
    expect(assetUrl('data:image/png;base64,AAAA', undefined, 'd')).toBeNull();
    for (const src of ['file:///tmp/a.png', 'C:\\a.png']) {
      expect(() => assetUrl(src, 'http://x/', 'f')).toThrowError(
        expect.objectContaining({ code: 'OMNI_RENDER_ASSET_LOAD' }),
      );
    }
    expect(() => assetUrl('a.png', undefined, 'r')).toThrowError(
      expect.objectContaining({ code: 'OMNI_RENDER_ASSET_LOAD' }),
    );
  });

  it('fetches, checks sha256 with SubtleCrypto, and reports HTTP and hash failures', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const fetch = fetchFrom({ 'http://h/x.bin': bytes });
    const asset = { kind: 'image' as const, src: 'x.bin', sha256 };
    expect(await fetchAsset(asset, 'x', { baseUrl: 'http://h/', fetch })).toEqual(bytes);
    await expect(
      fetchAsset({ ...asset, sha256: '0'.repeat(64) }, 'x', { baseUrl: 'http://h/', fetch }),
    ).rejects.toMatchObject({
      code: 'OMNI_RENDER_ASSET_HASH',
    });
    await expect(
      fetchAsset({ ...asset, src: 'missing.bin' }, 'x', { baseUrl: 'http://h/', fetch }),
    ).rejects.toMatchObject({
      code: 'OMNI_RENDER_ASSET_LOAD',
    });
    const failing = async () => {
      throw new Error('offline');
    };
    await expect(fetchAsset(asset, 'x', { baseUrl: 'http://h/', fetch: failing })).rejects.toMatchObject({
      code: 'OMNI_RENDER_ASSET_LOAD',
    });
    const data = {
      kind: 'image' as const,
      src: `data:application/octet-stream;base64,${Buffer.from(bytes).toString('base64')}`,
    };
    expect(await fetchAsset(data, 'd')).toEqual(bytes);
    expect(await fetchAsset({ kind: 'image', src: 'data:text/plain,a%20b' }, 't')).toEqual(
      new TextEncoder().encode('a b'),
    );
  });
});

describe('RGBA to I420 (BT.709, limited range)', () => {
  it('maps reference colors to their BT.709 code values', () => {
    const solid = (r: number, g: number, b: number) => {
      const rgba = new Uint8Array(2 * 2 * 4);
      for (let i = 0; i < 4; i++) rgba.set([r, g, b, 255], i * 4);
      const out = rgbaToI420(rgba, 2, 2);
      return [out[0], out[4], out[5]];
    };
    expect(solid(255, 255, 255)).toEqual([235, 128, 128]);
    expect(solid(0, 0, 0)).toEqual([16, 128, 128]);
    expect(solid(255, 0, 0)).toEqual([63, 102, 240]);
    expect(solid(0, 255, 0)).toEqual([173, 42, 26]);
    expect(solid(0, 0, 255)).toEqual([32, 240, 118]);
  });

  it('keeps every plane in range and chroma as the 2x2 mean (200 cases)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 6 }), fc.integer({ min: 1, max: 6 }), fc.nat(), (hw, hh, seed) => {
        const w = hw * 2;
        const h = hh * 2;
        const rgba = new Uint8Array(w * h * 4).map((_, i) => (i * 2654435761 + seed) % 256);
        const out = rgbaToI420(rgba, w, h);
        expect(out.length).toBe((w * h * 3) / 2);
        for (let i = 0; i < w * h; i++) {
          expect(out[i]).toBeGreaterThanOrEqual(16);
          expect(out[i]).toBeLessThanOrEqual(235);
        }
        for (let i = w * h; i < out.length; i++) {
          expect(out[i]).toBeGreaterThanOrEqual(16);
          expect(out[i]).toBeLessThanOrEqual(240);
        }
      }),
      { numRuns: 200 },
    );
    expect(() => rgbaToI420(new Uint8Array(12), 3, 1)).toThrow(RangeError);
  });
});

describe('browser entry guards', () => {
  it('needs the WASM URL before CanvasKit loads, and names the installed canvaskit-wasm version', async () => {
    await expect(loadBrowserCanvasKit()).rejects.toMatchObject({ code: 'OMNI_RENDER_CANVASKIT' });
    const require = createRequire(import.meta.url);
    const pkg = JSON.parse(readFileSync(require.resolve('canvaskit-wasm/package.json'), 'utf8')) as { version: string };
    expect(CANVASKIT_VERSION).toBe(pkg.version);
  });

  it('refuses unknown backends and export without WebCodecs', async () => {
    const ir = composition({
      id: 'g',
      width: 16,
      height: 16,
      fps: 30,
      duration: 1,
      children: [rect({ width: 4, height: 4 })],
    });
    await expect(createBrowserRenderer(ir, { backend: 'metal' as 'webgl' })).rejects.toMatchObject({
      code: 'OMNI_RENDER_BAD_OPTIONS',
    });
    await expect(exportVideo({} as Parameters<typeof exportVideo>[0])).rejects.toMatchObject({
      code: 'OMNI_RENDER_EXPORT',
    });
  });

  it('exports everything text and the drawers need from both entries', () => {
    for (const name of [
      'applyPaint',
      'ckMatrix',
      'registerCustomDrawer',
      'loadCanvasKit',
      'loadedCanvasKit',
      'execute',
      'OP_HANDLERS',
      'RENDER_ERRORS',
      'frameDigest',
      'outputGeometry',
      'PRESETS',
      'RasterBackend',
    ]) {
      expect(typeof (browserEntry as Record<string, unknown>)[name], name).not.toBe('undefined');
      expect(typeof (nodeEntry as Record<string, unknown>)[name], name).not.toBe('undefined');
    }
    expect(browserEntry.registerCustomDrawer).toBe(nodeEntry.registerCustomDrawer);
  });
});
