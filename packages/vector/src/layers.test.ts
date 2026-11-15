import { composition, ellipse, keyframes, rect } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { art, diffCount, H, maxDiff, panel, pixel, renderFrame, scene, W } from '../test/helpers.ts';
import { mask, transition } from './api.ts';

const disc = (id: string, fill = '#ffffff', r = 30) =>
  ellipse({ id, x: W / 2, y: H / 2, width: r * 2, height: r * 2, fill });

describe('track mattes', () => {
  it('shows the content only where the matte is opaque, and the matte itself never draws', async () => {
    const r = await renderFrame(scene([mask(art(), disc('m'))]));
    const base = await renderFrame(scene([art()]));
    expect(pixel(r, W / 2, H / 2)).toEqual(pixel(base, W / 2, H / 2));
    expect(pixel(r, 4, 4)[3]).toBe(0);
    expect(pixel(r, W / 2 + 40, H / 2)[3]).toBe(0);
  });

  it('invert shows the content everywhere else', async () => {
    const r = await renderFrame(scene([mask(art(), disc('m'), { invert: true })]));
    const base = await renderFrame(scene([art()]));
    expect(pixel(r, W / 2, H / 2)[3]).toBe(0);
    expect(pixel(r, 4, 4)).toEqual(pixel(base, 4, 4));
  });

  it('luma mode follows the brightness of the matte, and invert flips it', async () => {
    const matte = (fill: string) => disc('m', fill);
    const white = await renderFrame(scene([mask(panel('c', '#ff0000'), matte('#ffffff'), { mode: 'luma' })]));
    const grey = await renderFrame(scene([mask(panel('c', '#ff0000'), matte('#808080'), { mode: 'luma' })]));
    const black = await renderFrame(scene([mask(panel('c', '#ff0000'), matte('#000000'), { mode: 'luma' })]));
    expect(pixel(white, W / 2, H / 2)[3]).toBe(255);
    expect(pixel(grey, W / 2, H / 2)[3]).toBeGreaterThan(100);
    expect(pixel(grey, W / 2, H / 2)[3]).toBeLessThan(155);
    expect(pixel(black, W / 2, H / 2)[3]).toBe(0);
    const alphaMode = await renderFrame(scene([mask(panel('c', '#ff0000'), matte('#000000'))]));
    expect(pixel(alphaMode, W / 2, H / 2)[3]).toBe(255);
    const inverted = await renderFrame(
      scene([mask(panel('c', '#ff0000'), matte('#000000'), { mode: 'luma', invert: true })]),
    );
    expect(pixel(inverted, 4, 4)[3]).toBe(255);
  });

  it('feather softens the matte edge', async () => {
    const hard = await renderFrame(scene([mask(panel('c', '#ff0000'), disc('m'))]));
    const soft = await renderFrame(scene([mask(panel('c', '#ff0000'), disc('m'), { feather: 6 })]));
    const x = W / 2 + 33;
    expect(pixel(hard, x, H / 2)[3]).toBe(0);
    expect(pixel(soft, x, H / 2)[3]).toBeGreaterThan(5);
    expect(pixel(soft, W / 2, H / 2)[3]).toBe(255);
  });

  it('animates: a matte that grows reveals the content', async () => {
    const grow = ellipse({
      id: 'm',
      x: W / 2,
      y: H / 2,
      width: keyframes([
        [0, 0],
        [1, W * 2],
      ]),
      height: keyframes([
        [0, 0],
        [1, W * 2],
      ]),
      fill: '#fff',
    });
    const ir = scene([mask(art(), grow)]);
    const early = await renderFrame(ir, 0);
    const late = await renderFrame(ir, 10);
    expect(pixel(early, W / 2, H / 2)[3]).toBe(0);
    expect(pixel(late, 3, 3)[3]).toBe(255);
  });

  it('needs exactly two children', async () => {
    const one = scene([{ ...mask(art(), disc('m')), children: [art()] }]);
    await expect(renderFrame(one)).rejects.toMatchObject({ code: 'OMNI_VECTOR_BAD_TRANSITION' });
  });
});

describe('transitions', () => {
  const from = () => panel('from', '#ff0000');
  const to = () => panel('to', '#0000ff');
  const at = (kind: string, progress: number, more: object = {}) =>
    scene([transition(from(), to(), { kind: kind as never, progress, ...more })]);

  it.each(['crossfade', 'wipe', 'push', 'zoom', 'shape'])(
    '%s shows only the first scene at 0 and only the second at 1',
    async (kind) => {
      const first = await renderFrame(at(kind, 0));
      const second = await renderFrame(at(kind, 1));
      expect(first.hash).toBe((await renderFrame(scene([from()]))).hash);
      expect(second.hash).toBe((await renderFrame(scene([to()]))).hash);
    },
  );

  it('crossfade mixes the two scenes', async () => {
    const mid = pixel(await renderFrame(at('crossfade', 0.5)), 10, 10);
    expect(mid[0]).toBeGreaterThan(115);
    expect(mid[0]).toBeLessThan(140);
    expect(mid[2]).toBeGreaterThan(115);
    expect(mid[2]).toBeLessThan(140);
    expect(mid[3]).toBe(255);
  });

  it('wipe moves its edge across the frame in the angle direction', async () => {
    const left = await renderFrame(at('wipe', 0.5, { angle: 0, softness: 0.05 }));
    expect(pixel(left, 5, 45)[2]).toBe(255);
    expect(pixel(left, W - 5, 45)[0]).toBe(255);
    const down = await renderFrame(at('wipe', 0.5, { angle: 90, softness: 0.05 }));
    expect(pixel(down, 80, 3)[2]).toBe(255);
    expect(pixel(down, 80, H - 3)[0]).toBe(255);
    const back = await renderFrame(at('wipe', 0.5, { angle: 180, softness: 0.05 }));
    expect(pixel(back, 5, 45)[0]).toBe(255);
    expect(pixel(back, W - 5, 45)[2]).toBe(255);
  });

  it('wipe edge position follows progress monotonically', async () => {
    let seen = -1;
    for (const p of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const r = await renderFrame(at('wipe', p, { softness: 0.02 }));
      let edge = 0;
      while (edge < W && pixel(r, edge, 45)[2] > 200) edge++;
      expect(edge).toBeGreaterThan(seen);
      seen = edge;
    }
  });

  it('push slides both scenes along the angle', async () => {
    const r = await renderFrame(at('push', 0.25));
    // The new scene has entered a quarter of the width from the left; the old one was pushed right.
    const x = Math.round(W * 0.25);
    expect(pixel(r, x - 3, 45)[2]).toBe(255);
    expect(pixel(r, x + 3, 45)[0]).toBe(255);
  });

  it('shape reveal grows the chosen shape from the origin', async () => {
    const small = await renderFrame(at('shape', 0.2, { shape: 'circle' }));
    expect(pixel(small, W / 2, H / 2)[2]).toBe(255);
    expect(pixel(small, 3, 3)[0]).toBe(255);
    const corner = await renderFrame(at('shape', 0.2, { shape: 'circle', origin: [0, 0] }));
    expect(pixel(corner, 3, 3)[2]).toBe(255);
    expect(pixel(corner, W / 2, H / 2)[0]).toBe(255);
    const star = await renderFrame(at('shape', 0.45, { shape: 'star' }));
    const diamond = await renderFrame(at('shape', 0.45, { shape: 'diamond' }));
    const custom = await renderFrame(at('shape', 0.45, { shape: 'path', shapePath: 'M -10 -10 H 10 V 10 H -10 Z' }));
    expect(diffCount(star, diamond)).toBeGreaterThan(100);
    expect(diffCount(custom, diamond)).toBeGreaterThan(100);
    const bigger = await renderFrame(at('shape', 0.97, { shape: 'circle' }));
    expect(pixel(bigger, 5, 5)[2]).toBe(255);
  });

  it('shape reveal shows only the second scene inside the shape, even when it is translucent', async () => {
    const r = await renderFrame(
      scene([transition(from(), panel('to', '#0000ff80'), { kind: 'shape', progress: 0.5, shape: 'circle' })]),
    );
    const inside = pixel(r, W / 2, H / 2);
    expect(inside[0]).toBe(0);
    expect(inside[2]).toBe(255);
    expect(inside[3]).toBeGreaterThan(120);
    expect(inside[3]).toBeLessThan(135);
    expect(pixel(r, 2, 2)).toEqual([255, 0, 0, 255]);
  });

  it('plays between two real scenes over time', async () => {
    const ir = composition({
      id: 'play',
      width: W,
      height: H,
      fps: 10,
      duration: 2,
      children: [
        transition(art('a'), rect({ id: 'b', x: W / 2, y: H / 2, width: W, height: H, fill: '#40c070' }), {
          kind: 'wipe',
          progress: keyframes([
            [0, 0],
            [1, 1, 'cubic-in-out'],
          ]),
        }),
      ],
    });
    const frames = await Promise.all([0, 5, 10, 15].map((f) => renderFrame(ir, f)));
    expect(new Set(frames.map((f) => f.hash)).size).toBe(3);
    expect(frames[2]?.hash).toBe(frames[3]?.hash);
    expect(maxDiff(frames[0] as never, frames[1] as never)).toBeGreaterThan(50);
  });
});
