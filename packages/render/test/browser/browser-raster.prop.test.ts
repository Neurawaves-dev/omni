/**
 * The browser CPU raster backend draws exactly what the Node raster backend
 * draws: random compositions rendered through createBrowserRenderer (with
 * assets coming through its loader) give the bytes of the Node renderer,
 * frame by frame and at off-grid times, and SubtleCrypto hashes equal
 * node:crypto ones. The same check in a real browser is
 * examples/browser/parity.ts.
 */
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { arbComposition } from '../../../core/test/arbitraries.ts';
import { BrowserRasterBackend } from '../../src/browser/raster-backend.ts';
import { createBrowserRenderer } from '../../src/browser/renderer.ts';
import { createFrameRenderer, frameDigest, frameHash, loadCanvasKit } from '../../src/index.ts';

let png: Uint8Array;
let browser: BrowserRasterBackend;

beforeAll(async () => {
  const ck = await loadCanvasKit();
  const pixels = new Uint8Array(320 * 200 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = (i >> 2) % 251;
    pixels[i + 1] = (i >> 9) % 241;
    pixels[i + 2] = 180;
    pixels[i + 3] = (i >> 2) % 7 === 0 ? 90 : 255;
  }
  const info = {
    width: 320,
    height: 200,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB,
  };
  const raw = ck.MakeImage(info, pixels, 320 * 4);
  png = raw?.encodeToBytes() as Uint8Array;
  raw?.delete();
  browser = new BrowserRasterBackend(ck);
});

afterAll(() => browser.dispose());

describe('browser raster backend', () => {
  it('renders random compositions to the Node bytes, on and off the frame grid (200 cases)', async () => {
    let drawn = 0;
    await fc.assert(
      fc.asyncProperty(
        arbComposition({ depth: 2 }),
        fc.nat(),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.boolean(),
        async ({ ir, drivers }, pick, offset, transparent) => {
          const frame = pick % ir.durationFrames;
          const options = {
            width: 160,
            height: 90,
            background: transparent ? null : '#101820',
            inputs: { drivers },
          } as const;
          const load = async () => png;
          const node = await createFrameRenderer(ir, { ...options, assets: { load } });
          const ours = await createBrowserRenderer(ir, { ...options, backend: browser, assets: { load } });
          try {
            let expected: string;
            try {
              expected = frameHash(node.render(frame));
            } catch (error) {
              expected = `error ${(error as { code?: string }).code}`;
            }
            let got: string;
            try {
              got = await ours.hash(frame);
              drawn++;
            } catch (error) {
              got = `error ${(error as { code?: string }).code}`;
            }
            expect(got).toBe(expected);
            if (!expected.startsWith('error')) {
              const t = (frame + offset) / 30;
              node.drawTime(t);
              ours.drawTime(t);
              expect(frameHash(ours.readPixels())).toBe(frameHash(node.readPixels()));
            }
          } finally {
            node.dispose();
            ours.dispose();
          }
        },
      ),
      { numRuns: 200 },
    );
    expect(drawn).toBeGreaterThan(150);
  });

  it('hashes with SubtleCrypto to the same SHA-256 as node:crypto (200 cases)', async () => {
    const samples = fc.sample(fc.uint8Array({ maxLength: 4096 }), 200);
    for (const bytes of samples) expect(await frameDigest(bytes)).toBe(frameHash(bytes));
  });

  it('draws a frame and the same time identically, and maps times to frames', async () => {
    const [scenario] = fc.sample(arbComposition({ depth: 1 }), { numRuns: 1, seed: 7 });
    if (scenario === undefined) throw new Error('no sample');
    const { ir } = scenario;
    const r = await createBrowserRenderer(ir, {
      backend: browser,
      width: 160,
      height: 90,
      assets: { load: async () => png },
    });
    try {
      const frame = Math.min(3, r.frameCount - 1);
      const a = frameHash(r.render(frame).slice());
      r.drawTime(r.timeOf(frame));
      expect(frameHash(r.readPixels())).toBe(a);
      expect(r.frameAt(r.timeOf(frame))).toBe(frame);
      expect(r.frameAt(-1)).toBe(0);
      expect(r.frameAt(1e9)).toBe(r.frameCount - 1);
      expect(r.kind).toBe('raster');
      expect(() => r.drawTime(Number.NaN)).toThrowError(expect.objectContaining({ code: 'OMNI_RENDER_BAD_RANGE' }));
    } finally {
      r.dispose();
    }
  });
});
