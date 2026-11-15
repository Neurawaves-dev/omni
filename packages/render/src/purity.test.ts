/**
 * R1.5 for drawing: evaluating and drawing frames, including layer cache
 * misses and hits, gradients, images, clips, dashes and trims, never reads
 * the clock, unseeded randomness or timers.
 */
import { composition, ellipse, group, image, path, rect, spring, tween } from '@omni/core';
import { withPurityGuard } from '@omni/core/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFrameRenderer, createNodeBackend, type NodeRasterBackend } from './index.ts';

let backend: NodeRasterBackend;
let png: Uint8Array;

beforeAll(async () => {
  backend = await createNodeBackend();
  const ck = backend.ck;
  const raw = ck.MakeImage(
    {
      width: 4,
      height: 4,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB,
    },
    new Uint8Array(64).map((_, i) => (i * 37) % 256),
    16,
  );
  png = raw?.encodeToBytes() as Uint8Array;
  raw?.delete();
});

afterAll(() => backend.dispose());

const GRADIENT = {
  type: 'radial',
  center: [0, 0],
  radius: 200,
  stops: [
    { offset: 0, color: '#7c3aed' },
    { offset: 1, color: '#0f172a' },
  ],
} as const;

const ir = composition({
  id: 'purity',
  width: 320,
  height: 180,
  fps: 30,
  duration: 1,
  assets: { tex: { kind: 'image', src: 'tex.png', width: 4, height: 4 } },
  children: [
    group({ id: 'bg', children: [rect({ x: 160, y: 90, width: 320, height: 180, fill: GRADIENT as never })] }),
    group({
      id: 'card',
      opacity: tween(0, 1, { duration: 0.3 }),
      clip: { shape: 'rect', x: -80, y: -50, width: 160, height: 100, radius: 12 },
      x: 160,
      y: spring(140, 90, { duration: 0.5, bounce: 0.2 }),
      children: [
        image({ asset: 'tex', width: 160, height: 100, sampling: 'linear' }),
        ellipse({
          width: 60,
          height: 60,
          stroke: '#ffffff',
          strokeWidth: 4,
          dash: [6, 4],
          trimEnd: tween(0, 1, { duration: 0.6 }),
        }),
      ],
    }),
    path({ d: 'M20 160 C 100 120, 220 200, 300 160', stroke: '#38bdf8', strokeWidth: 3, blend: 'screen' }),
  ],
});

describe('purity of drawing', () => {
  it('draws every frame without the clock, randomness or timers', async () => {
    const renderer = await createFrameRenderer(ir, { backend, assets: { load: async () => png } });
    for (let frame = 0; frame < renderer.frameCount; frame++) {
      expect(() => withPurityGuard(() => renderer.render(frame))).not.toThrow();
    }
    const stats = renderer.stats;
    expect((stats.cache?.hits ?? 0) + (stats.cache?.misses ?? 0)).toBeGreaterThan(0);
    renderer.dispose();
  });
});
