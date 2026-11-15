/** Pixel tests for the executor: shapes, matrices, strokes, layers, blend modes, clips and malformed frames. */
import { type Composition, ellipse, type FrameState, group, path, rect } from '@omni/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { near, type Pixels, pixels, renderFrame, scene } from '../../test/helpers.ts';
import { createNodeBackend, type NodeRasterBackend } from '../index.ts';

let backend: NodeRasterBackend;

beforeAll(async () => {
  backend = await createNodeBackend();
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
