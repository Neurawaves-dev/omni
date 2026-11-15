/** Pixel tests for paints: linear, radial and conic gradients, spreads, opacity, and image sampling. */
import { type Composition, composition, image, rect } from '@omni/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { near, type Pixels, renderFrame, scene } from '../../test/helpers.ts';
import { createNodeBackend, type NodeRasterBackend } from '../index.ts';

let backend: NodeRasterBackend;
let checker: Uint8Array;

beforeAll(async () => {
  backend = await createNodeBackend();
  // A 2x2 PNG: red, green / blue, white.
  const ck = backend.ck;
  const px = Uint8Array.of(255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255);
  const img = ck.MakeImage(
    {
      width: 2,
      height: 2,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB,
    },
    px,
    8,
  );
  checker = img?.encodeToBytes() as Uint8Array;
  img?.delete();
});

afterAll(() => backend.dispose());

const draw = (ir: Composition, frame = 0, options = {}): Promise<Pixels> =>
  renderFrame(ir, frame, { backend, ...options });

describe('gradients', () => {
  const full = (fill: unknown) => scene([rect({ x: 50, y: 50, width: 100, height: 100, fill: fill as never })]);

  it('draws a linear gradient across its axis', async () => {
    const p = await draw(
      full({
        type: 'linear',
        from: [-50, 0],
        to: [50, 0],
        stops: [
          { offset: 0, color: '#ff0000' },
          { offset: 1, color: '#0000ff' },
        ],
      }),
    );
    expect(near(p.at(0, 50), [255, 0, 0, 255], 4)).toBe(true);
    expect(near(p.at(99, 50), [0, 0, 255, 255], 4)).toBe(true);
    expect(near(p.at(50, 50), [126, 0, 129, 255], 4)).toBe(true);
  });

  it('interpolates stops in premultiplied space, as CSS does', async () => {
    const p = await draw(
      full({
        type: 'linear',
        from: [-50, 0],
        to: [50, 0],
        stops: [
          { offset: 0, color: '#ff0000' },
          { offset: 1, color: 'transparent' },
        ],
      }),
    );
    const mid = p.at(50, 50);
    expect(mid[0]).toBeGreaterThanOrEqual(250);
    expect(Math.abs(mid[3] - 128)).toBeLessThanOrEqual(4);
  });

  it('repeats and mirrors past the end', async () => {
    const stops = [
      { offset: 0, color: '#000000' },
      { offset: 1, color: '#ffffff' },
    ];
    const repeat = await draw(full({ type: 'linear', from: [-50, 0], to: [0, 0], stops, spread: 'repeat' }));
    const mirror = await draw(full({ type: 'linear', from: [-50, 0], to: [0, 0], stops, spread: 'mirror' }));
    const pad = await draw(full({ type: 'linear', from: [-50, 0], to: [0, 0], stops }));
    expect(repeat.at(60, 50)[0]).toBeLessThan(80);
    expect(mirror.at(60, 50)[0]).toBeGreaterThan(180);
    expect(pad.at(90, 50)[0]).toBe(255);
  });

  it('draws radial gradients from the center out', async () => {
    const p = await draw(
      full({
        type: 'radial',
        center: [0, 0],
        radius: 50,
        stops: [
          { offset: 0, color: '#ffffff' },
          { offset: 1, color: '#000000' },
        ],
      }),
    );
    expect(p.at(50, 50)[0]).toBeGreaterThan(245);
    expect(p.at(50, 1)[0]).toBeLessThan(15);
    expect(near(p.at(75, 50), [127, 127, 127, 255], 6)).toBe(true);
  });

  it('starts conic gradients at 12 o’clock and sweeps clockwise', async () => {
    const stops = [
      { offset: 0, color: '#ff0000' },
      { offset: 1, color: '#0000ff' },
    ];
    const p = await draw(full({ type: 'conic', center: [0, 0], angle: 0, stops }));
    const right = p.at(95, 50);
    const left = p.at(5, 50);
    const topRight = p.at(53, 5);
    expect(topRight[0]).toBeGreaterThan(240);
    expect(right[0]).toBeGreaterThan(right[2]);
    expect(left[2]).toBeGreaterThan(left[0]);
    const turned = await draw(full({ type: 'conic', center: [0, 0], angle: 90, stops }));
    expect(turned.at(95, 53)[0]).toBeGreaterThan(240);
  });

  it('applies opacity to gradient paints', async () => {
    const p = await draw(
      scene([
        rect({
          x: 50,
          y: 50,
          width: 100,
          height: 100,
          opacity: 0.5,
          fill: {
            type: 'linear',
            from: [-50, 0],
            to: [50, 0],
            stops: [
              { offset: 0, color: '#ff0000' },
              { offset: 1, color: '#ff0000' },
            ],
          },
        }),
      ]),
    );
    expect(near(p.at(50, 50), [255, 0, 0, 128], 1)).toBe(true);
  });
});

describe('images', () => {
  const imageScene = (sampling: 'nearest' | 'linear' | 'cubic') =>
    composition({
      id: 'img',
      width: 100,
      height: 100,
      fps: 30,
      duration: 1,
      assets: { checker: { kind: 'image', src: 'checker.png', width: 2, height: 2 } },
      children: [image({ asset: 'checker', x: 50, y: 50, width: 100, height: 100, sampling })],
    });
  const load = async () => checker;

  it('draws each source pixel as a block with nearest sampling', async () => {
    const p = await draw(imageScene('nearest'), 0, { assets: { load } });
    expect(p.at(25, 25)).toEqual([255, 0, 0, 255]);
    expect(p.at(75, 25)).toEqual([0, 255, 0, 255]);
    expect(p.at(25, 75)).toEqual([0, 0, 255, 255]);
    expect(p.at(75, 75)).toEqual([255, 255, 255, 255]);
  });

  it('blends neighbors with linear and cubic sampling', async () => {
    for (const sampling of ['linear', 'cubic'] as const) {
      const p = await draw(imageScene(sampling), 0, { assets: { load } });
      const center = p.at(50, 50);
      expect(center[0]).toBeGreaterThan(60);
      expect(center[1]).toBeGreaterThan(60);
      expect(center[2]).toBeGreaterThan(60);
    }
  });

  it('rejects an asset whose declared size is wrong', async () => {
    const ir = composition({
      id: 'img',
      width: 10,
      height: 10,
      fps: 30,
      duration: 1,
      assets: { checker: { kind: 'image', src: 'checker.png', width: 3, height: 2 } },
      children: [image({ asset: 'checker', width: 10, height: 10 })],
    });
    await expect(draw(ir, 0, { assets: { load } })).rejects.toMatchObject({ code: 'OMNI_RENDER_ASSET_SIZE' });
  });
});
