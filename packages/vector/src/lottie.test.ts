import { composition, keyframes } from '@omni/core';
import { withPurityGuard } from '@omni/core/test-utils';
import { createFrameRenderer, frameHash } from '@omni/render';
import { describe, expect, it } from 'vitest';
import { SQUARE } from '../test/fixtures.ts';
import { diffCount, pixel, renderFrame, scene } from '../test/helpers.ts';
import { lottie } from './api.ts';
import { lottieAsset, lottieInfo, lottiePlayback } from './lottie.ts';

const clip = lottieAsset(SQUARE);
const play = (frame: unknown, extra: object = {}) =>
  scene([lottie({ id: 'clip', asset: 'clip', x: 80, y: 45, frame: frame as number, ...extra })], { clip });

describe('lottie', () => {
  it('parses the animation when the renderer is made, so frames are pure (Skottie reads the clock while parsing)', async () => {
    // A clip no other test has used: its first parse happens in this renderer.
    const fresh = lottieAsset({ ...SQUARE, nm: 'fresh-under-guard' });
    const ir = scene([lottie({ id: 'clip', asset: 'fresh', x: 80, y: 45, frame: 12 })], { fresh });
    const renderer = await createFrameRenderer(ir, { background: null });
    try {
      const guarded = frameHash(withPurityGuard(() => renderer.render(0)));
      expect(guarded).toBe((await renderFrame(ir)).hash);
    } finally {
      renderer.dispose();
    }
  });

  it('reads the header of a Lottie file and builds a data asset', () => {
    expect(lottieInfo(JSON.stringify(SQUARE))).toEqual({ width: 100, height: 100, fps: 30, frames: 60, duration: 2 });
    expect(clip).toMatchObject({ kind: 'lottie', width: 100, height: 100, duration: 2 });
    expect(clip.src.startsWith('data:application/json;base64,')).toBe(true);
    expect(() => lottieInfo('{"w":1}')).toThrowError(/numeric "fr"/);
    expect(() => lottieInfo('nope')).toThrowError(/valid JSON/);
  });

  it('draws the animation at the requested frame, the same on every seek', async () => {
    const f0 = await renderFrame(play(0));
    const f30 = await renderFrame(play(30));
    const f60 = await renderFrame(play(60));
    expect(f0.hash).not.toBe(f30.hash);
    expect(f30.hash).not.toBe(f60.hash);
    // The square starts left of center and ends right of it.
    expect(pixel(f0, 80 - 20 + 2, 45)[3]).toBeGreaterThan(0);
    expect(pixel(f0, 80 + 20 + 8, 45)[3]).toBe(0);
    expect(pixel(f60, 80 + 20 - 2, 45)[3]).toBeGreaterThan(0);
    const order = [60, 0, 30, 0, 60, 30];
    const again: Record<number, string> = {};
    for (const f of order) again[f] = (await renderFrame(play(f))).hash;
    expect(again[0]).toBe(f0.hash);
    expect(again[30]).toBe(f30.hash);
    expect(again[60]).toBe(f60.hash);
  });

  it('blends fractional frames and clamps frames outside the animation', async () => {
    const a = await renderFrame(play(10));
    const b = await renderFrame(play(10.5));
    const c = await renderFrame(play(11));
    expect(a.hash).not.toBe(b.hash);
    expect(b.hash).not.toBe(c.hash);
    expect((await renderFrame(play(500))).hash).toBe((await renderFrame(play(60))).hash);
    expect((await renderFrame(play(-4))).hash).toBe((await renderFrame(play(0))).hash);
  });

  it('fits into a box and draws at the node transform', async () => {
    const small = await renderFrame(play(30, { width: 50 }));
    const full = await renderFrame(play(30));
    expect(diffCount(small, full)).toBeGreaterThan(50);
    const moved = await renderFrame(play(30, { x: 40, rotation: 0 }));
    expect(moved.hash).not.toBe(full.hash);
  });

  it('lottiePlayback follows local time, looping or holding', async () => {
    const info = lottieInfo(JSON.stringify(SQUARE));
    const ctx = (t: number) => ({ t }) as never;
    expect(lottiePlayback(info)(ctx(0.5))).toBe(15);
    expect(lottiePlayback(info)(ctx(5))).toBe(60);
    expect(lottiePlayback(info, { loop: true })(ctx(2.5))).toBeCloseTo(15, 9);
    expect(lottiePlayback(info, { speed: 2, offset: 0.5 })(ctx(0.25))).toBe(30);
    const ir = composition({
      id: 'p',
      width: 160,
      height: 90,
      fps: 10,
      duration: 2,
      assets: { clip },
      children: [lottie({ id: 'clip', asset: 'clip', x: 80, y: 45, frame: lottiePlayback(info) })],
    });
    expect((await renderFrame(ir, 0)).hash).not.toBe((await renderFrame(ir, 10)).hash);
    expect((await renderFrame(ir, 10)).hash).toBe((await renderFrame(play(30))).hash);
  });

  it('animates frame with keyframes like any prop', async () => {
    const ir = scene(
      [
        lottie({
          id: 'clip',
          asset: 'clip',
          x: 80,
          y: 45,
          frame: keyframes([
            [0, 0],
            [1, 60],
          ]),
        }),
      ],
      { clip },
    );
    expect((await renderFrame(ir, 5)).hash).toBe((await renderFrame(play(30))).hash);
  });

  it('reports a missing asset and a file asset whose bytes are not loaded', async () => {
    await expect(renderFrame(scene([lottie({ id: 'x', asset: '' })]))).rejects.toMatchObject({
      code: 'OMNI_VECTOR_ASSET_MISSING',
    });
    const file = scene([lottie({ id: 'x', asset: 'f' })], { f: { kind: 'lottie', src: 'never-loaded.json' } });
    await expect(renderFrame(file)).rejects.toMatchObject({ code: 'OMNI_VECTOR_ASSET_MISSING' });
  });
});
