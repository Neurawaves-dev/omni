import { type Composition, composition, ellipse, type FrameState, group, image, path, rect } from '@omni/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { near, type Pixels, pixels, renderFrame, scene } from '../../test/helpers.ts';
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

/** Draw a hand-made FrameState. */
function drawState(state: FrameState): Pixels {
  const surface = backend.createSurface(state.width, state.height);
  try {
    backend.draw(state, surface, {});
    return pixels(backend.readPixels(surface).slice(), state.width, state.height);
  } finally {
    backend.disposeSurface(surface);
  }
}

const RED = [255, 0, 0, 255];
const CLEAR = [0, 0, 0, 0];

describe('fills and shapes', () => {
  it('fills a rect with an exact color and leaves the rest transparent', async () => {
    const p = await draw(scene([rect({ x: 50, y: 50, width: 40, height: 40, fill: '#ff0000' })]));
    expect(p.at(50, 50)).toEqual(RED);
    expect(p.at(31, 31)).toEqual(RED);
    expect(p.at(10, 10)).toEqual(CLEAR);
    expect(p.at(71, 50)).toEqual(CLEAR);
  });

  it('rounds rect corners', async () => {
    const p = await draw(scene([rect({ x: 50, y: 50, width: 60, height: 60, radius: 20, fill: '#ff0000' })]));
    expect(p.at(50, 50)).toEqual(RED);
    expect(p.at(21, 21)[3]).toBe(0);
    expect(p.at(50, 21)).toEqual(RED);
  });

  it('draws per-corner radii', async () => {
    const p = await draw(
      scene([rect({ x: 50, y: 50, width: 60, height: 60, radius: [0, 25, 0, 0], fill: '#ff0000' })]),
    );
    expect(p.at(21, 21)).toEqual(RED);
    expect(p.at(78, 21)[3]).toBe(0);
  });

  it('draws ellipses inside their box', async () => {
    const p = await draw(scene([ellipse({ x: 50, y: 50, width: 80, height: 40, fill: '#ff0000' })]));
    expect(p.at(50, 50)).toEqual(RED);
    expect(p.at(15, 50)).toEqual(RED);
    expect(p.at(12, 33)[3]).toBe(0);
    expect(p.at(50, 25)[3]).toBe(0);
  });

  it('honors the even-odd fill rule', async () => {
    const d = 'M10 10 H90 V90 H10 Z M30 30 H70 V70 H30 Z';
    const evenodd = await draw(scene([path({ d, fill: '#ff0000', fillRule: 'evenodd' })]));
    expect(evenodd.at(50, 50)).toEqual(CLEAR);
    expect(evenodd.at(20, 20)).toEqual(RED);
    const nonzero = await draw(scene([path({ d, fill: '#ff0000' })]));
    expect(nonzero.at(50, 50)).toEqual(RED);
  });

  it('applies the world matrix: rotation turns a square into a diamond', async () => {
    const square = rect({ x: 50, y: 50, width: 40, height: 40, fill: '#ff0000' });
    const plain = await draw(scene([square]));
    const turned = await draw(scene([rect({ x: 50, y: 50, width: 40, height: 40, fill: '#ff0000', rotation: 45 })]));
    expect(plain.at(50, 26)[3]).toBe(0);
    expect(turned.at(50, 26)).toEqual(RED);
    expect(turned.at(31, 31)[3]).toBe(0);
  });

  it('scales to an output size with the same aspect ratio', async () => {
    const p = await draw(scene([rect({ x: 25, y: 25, width: 10, height: 10, fill: '#ff0000' })]), 0, {
      width: 200,
      height: 200,
    });
    expect(p.width).toBe(200);
    expect(p.at(50, 50)).toEqual(RED);
    expect(p.at(25, 25)[3]).toBe(0);
  });
});

describe('strokes', () => {
  it('strokes a rect outline and leaves the inside empty', async () => {
    const p = await draw(scene([rect({ x: 50, y: 50, width: 60, height: 60, stroke: '#ff0000', strokeWidth: 4 })]));
    expect(p.at(20, 50)).toEqual(RED);
    expect(p.at(50, 50)).toEqual(CLEAR);
  });

  it('dashes a line', async () => {
    const p = await draw(scene([path({ d: 'M0 50 H100', stroke: '#ff0000', strokeWidth: 10, dash: [10, 10] })]));
    expect(p.at(5, 50)).toEqual(RED);
    expect(p.at(15, 50)).toEqual(CLEAR);
    expect(p.at(25, 50)).toEqual(RED);
    expect(p.at(35, 50)).toEqual(CLEAR);
  });

  it('offsets the dash pattern', async () => {
    const p = await draw(
      scene([path({ d: 'M0 50 H100', stroke: '#ff0000', strokeWidth: 10, dash: [10, 10], dashOffset: 10 })]),
    );
    expect(p.at(5, 50)).toEqual(CLEAR);
    expect(p.at(15, 50)).toEqual(RED);
  });

  it('trims a stroke to a fraction of its length', async () => {
    const p = await draw(scene([path({ d: 'M0 50 H100', stroke: '#ff0000', strokeWidth: 10, trimEnd: 0.5 })]));
    expect(p.at(25, 50)).toEqual(RED);
    expect(p.at(75, 50)).toEqual(CLEAR);
  });

  it('wraps a trim shifted past the end', async () => {
    const p = await draw(
      scene([
        path({ d: 'M0 50 H100', stroke: '#ff0000', strokeWidth: 10, trimStart: 0, trimEnd: 0.5, trimOffset: 0.75 }),
      ]),
    );
    expect(p.at(10, 50)).toEqual(RED);
    expect(p.at(50, 50)).toEqual(CLEAR);
    expect(p.at(90, 50)).toEqual(RED);
  });

  it('starts ellipse trims at 12 o’clock and runs clockwise', async () => {
    const p = await draw(
      scene([ellipse({ x: 50, y: 50, width: 80, height: 80, stroke: '#ff0000', strokeWidth: 6, trimEnd: 0.25 })]),
    );
    expect(p.at(56, 10)).toEqual(RED);
    expect(p.at(90, 50)[3]).toBeLessThan(255);
    expect(p.at(80, 22)).toEqual(RED);
    expect(p.at(44, 10)).toEqual(CLEAR);
    expect(p.at(10, 50)).toEqual(CLEAR);
  });

  it('draws nothing for an empty trim', async () => {
    const p = await draw(
      scene([path({ d: 'M0 50 H100', stroke: '#ff0000', strokeWidth: 10, trimStart: 0.4, trimEnd: 0.4 })]),
    );
    expect(p.at(40, 50)).toEqual(CLEAR);
  });

  it('draws round caps beyond the end of a line', async () => {
    const butt = await draw(scene([path({ d: 'M20 50 H80', stroke: '#ff0000', strokeWidth: 10 })]));
    const round = await draw(
      scene([path({ d: 'M20 50 H80', stroke: '#ff0000', strokeWidth: 10, strokeCap: 'round' })]),
    );
    expect(butt.at(16, 50)).toEqual(CLEAR);
    expect(round.at(16, 50)).toEqual(RED);
  });
});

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

describe('opacity, layers and blend modes', () => {
  it('composites a group with opacity as one layer', async () => {
    const p = await draw(
      scene([
        group({
          opacity: 0.5,
          children: [
            rect({ x: 40, y: 50, width: 40, height: 40, fill: '#ff0000' }),
            rect({ x: 60, y: 50, width: 40, height: 40, fill: '#0000ff' }),
          ],
        }),
      ]),
    );
    expect(near(p.at(50, 50), [0, 0, 255, 128], 1)).toBe(true);
    expect(near(p.at(25, 50), [255, 0, 0, 128], 1)).toBe(true);
  });

  it('composites fill and stroke of one leaf together', async () => {
    const p = await draw(
      scene([
        rect({
          x: 50,
          y: 50,
          width: 60,
          height: 60,
          fill: '#ff0000',
          stroke: '#0000ff',
          strokeWidth: 10,
          opacity: 0.5,
        }),
      ]),
    );
    // Inner half of the stroke, over the fill: blue only, at half opacity.
    expect(near(p.at(22, 50), [0, 0, 255, 128], 1)).toBe(true);
    expect(near(p.at(50, 50), [255, 0, 0, 128], 1)).toBe(true);
  });

  it('blends leaves with the backdrop', async () => {
    const over = (blend: string) =>
      scene([
        rect({ x: 50, y: 50, width: 100, height: 100, fill: '#ff0000' }),
        rect({ x: 50, y: 50, width: 40, height: 40, fill: '#00ff00', blend: blend as never }),
      ]);
    expect((await draw(over('multiply'))).at(50, 50)).toEqual([0, 0, 0, 255]);
    expect((await draw(over('screen'))).at(50, 50)).toEqual([255, 255, 0, 255]);
    expect((await draw(over('plus'))).at(50, 50)).toEqual([255, 255, 0, 255]);
    expect((await draw(over('difference'))).at(50, 50)).toEqual([255, 255, 0, 255]);
    expect((await draw(over('normal'))).at(50, 50)).toEqual([0, 255, 0, 255]);
  });

  it('blends a whole group with the backdrop', async () => {
    const p = await draw(
      scene([
        rect({ x: 50, y: 50, width: 100, height: 100, fill: '#ff0000' }),
        group({ blend: 'multiply', children: [rect({ x: 50, y: 50, width: 40, height: 40, fill: '#00ff00' })] }),
      ]),
    );
    expect(p.at(50, 50)).toEqual([0, 0, 0, 255]);
    expect(p.at(10, 10)).toEqual([255, 0, 0, 255]);
  });
});

describe('clips', () => {
  const red = rect({ x: 50, y: 50, width: 100, height: 100, fill: '#ff0000' });

  it('clips to a rect in the group’s local space', async () => {
    const p = await draw(
      scene([group({ clip: { shape: 'rect', x: 0, y: 0, width: 50, height: 100 }, children: [red] })]),
    );
    expect(p.at(25, 50)).toEqual(RED);
    expect(p.at(75, 50)).toEqual(CLEAR);
  });

  it('clips to an ellipse', async () => {
    const p = await draw(
      scene([group({ clip: { shape: 'ellipse', x: 10, y: 10, width: 80, height: 80 }, children: [red] })]),
    );
    expect(p.at(50, 50)).toEqual(RED);
    expect(p.at(12, 12)).toEqual(CLEAR);
  });

  it('clips to a path and follows the group transform', async () => {
    const p = await draw(
      scene([
        group({
          x: 50,
          y: 50,
          rotation: 45,
          clip: { shape: 'path', d: 'M-20 -20 H20 V20 H-20 Z' },
          children: [rect({ width: 200, height: 200, fill: '#ff0000' })],
        }),
      ]),
    );
    expect(p.at(50, 26)).toEqual(RED);
    expect(p.at(31, 31)).toEqual(CLEAR);
  });

  it('clips nested groups to the intersection', async () => {
    const p = await draw(
      scene([
        group({
          clip: { shape: 'rect', x: 0, y: 0, width: 60, height: 100 },
          children: [group({ clip: { shape: 'rect', x: 40, y: 0, width: 60, height: 100 }, children: [red] })],
        }),
      ]),
    );
    expect(p.at(50, 50)).toEqual(RED);
    expect(p.at(30, 50)).toEqual(CLEAR);
    expect(p.at(70, 50)).toEqual(CLEAR);
  });
});

describe('malformed frames', () => {
  const base = { t: 0, frame: 0, width: 10, height: 10 };

  it('rejects a begin without an end', () => {
    expect(() =>
      drawState({ ...base, ops: [{ op: 'begin', id: 'g', opacity: 0.5, blend: 'normal', clip: null }] }),
    ).toThrowError(expect.objectContaining({ code: 'OMNI_RENDER_BAD_FRAME' }));
  });

  it('rejects an end that closes nothing', () => {
    expect(() => drawState({ ...base, ops: [{ op: 'end', id: 'g' }] })).toThrowError(
      expect.objectContaining({ code: 'OMNI_RENDER_BAD_FRAME' }),
    );
  });

  it('rejects path data that does not parse', async () => {
    await expect(draw(scene([path({ d: 'M0 0 L', fill: '#fff' })]))).rejects.toMatchObject({
      code: 'OMNI_RENDER_BAD_PATH',
    });
  });

  it('culls leaves wholly outside the canvas', async () => {
    const renderer = await import('../index.ts').then((m) =>
      m.createFrameRenderer(scene([rect({ x: -500, y: 50, width: 40, height: 40, fill: '#ff0000' })]), {
        backend,
        layerCache: false,
      }),
    );
    renderer.render(0);
    expect(renderer.stats.draw.culled).toBe(1);
    renderer.dispose();
  });
});
