/**
 * P1 at the byte level: rendering the same frame twice on one backend gives
 * identical bytes, whatever was rendered before, in what order, and with how
 * much room in the layer cache. Frames are drawn under the purity guard (R1.5).
 */
import { withPurityGuard } from '@omni/core/test-utils';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { arbComposition } from '../../core/test/arbitraries.ts';
import { checkProperty } from '../../core/test/property.ts';
import {
  createNodeBackend,
  FrameRenderer,
  type FrameRendererOptions,
  frameHash,
  type NodeRasterBackend,
} from './index.ts';

let backend: NodeRasterBackend;

beforeAll(async () => {
  backend = await createNodeBackend();
  // arbComposition's image asset: "img", assets/img.png, 320x200. Any decodable image of that size works.
  const ck = backend.ck;
  const pixels = new Uint8Array(320 * 200 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = (i >> 2) % 251;
    pixels[i + 1] = (i >> 9) % 241;
    pixels[i + 2] = 180;
    pixels[i + 3] = (i >> 2) % 7 === 0 ? 90 : 255;
  }
  const raw = ck.MakeImage(
    {
      width: 320,
      height: 200,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB,
    },
    pixels,
    320 * 4,
  );
  const png = raw?.encodeToBytes() as Uint8Array;
  raw?.delete();
  backend.images.add('img', 'assets/img.png', png, { width: 320, height: 200 });
});

afterAll(() => backend.dispose());

function outcome(renderer: FrameRenderer, frame: number): string {
  try {
    return frameHash(withPurityGuard(() => renderer.render(frame)));
  } catch (error) {
    return `error ${(error as { code?: string }).code ?? (error as Error).message}`;
  }
}

describe('P1: byte-identical frames (property)', () => {
  it('renders a frame to the same bytes cold, after other frames, and with a starved cache', () => {
    const tally = { runs: 0, errors: 0, layered: 0 };
    checkProperty(
      fc.property(
        arbComposition({ depth: 2 }),
        fc.nat(),
        fc.boolean(),
        fc.boolean(),
        ({ ir, drivers }, pick, ignoreCost, transparent) => {
          const frame = pick % ir.durationFrames;
          const base: FrameRendererOptions = {
            width: 160,
            height: 90,
            background: transparent ? null : '#101820',
            inputs: { drivers },
          };
          const cold = new FrameRenderer(ir, backend, false, { ...base, layerCache: { ignoreCost } });
          const warm = new FrameRenderer(ir, backend, false, { ...base, layerCache: { ignoreCost, maxBytes: 4096 } });
          try {
            const expected = outcome(cold, frame);
            for (const before of [frame - 2, frame - 1]) if (before >= 0) outcome(warm, before);
            expect(outcome(warm, frame)).toBe(expected);
            expect(outcome(warm, frame)).toBe(expected);
            expect(outcome(cold, frame)).toBe(expected);
            tally.runs++;
            if (expected.startsWith('error')) tally.errors++;
            if ((cold.stats.cache?.hits ?? 0) + (cold.stats.cache?.misses ?? 0) > 0) tally.layered++;
          } finally {
            cold.dispose();
            warm.dispose();
          }
        },
      ),
    );
    // Guard against a vacuous pass: most cases draw real frames, and some draw through cached layers.
    // The layered share is seed-dependent and sits near 5% (one seed in five gave exactly 0.05), so the bound is 2%.
    expect(tally.errors / tally.runs).toBeLessThan(0.05);
    expect(tally.layered / tally.runs).toBeGreaterThan(0.02);
  });
});
