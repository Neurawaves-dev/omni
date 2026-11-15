/**
 * Text through the whole pipeline: evaluate, then the executor and the text
 * drawer on the Node raster backend.
 */
import { tween } from '@omni/core';
import { createFrameRenderer, frameHash } from '@omni/render';
import { beforeAll, describe, expect, it } from 'vitest';
import { diff, inkBox, inkSum, renderRgba, scene, textOp } from '../test/helpers.ts';
import { text, textReady } from './index.ts';

beforeAll(async () => {
  await textReady();
});

const W = 400;

describe('static text', () => {
  it('draws inside the ink bounds it reports, centered on its origin by default', async () => {
    const ir = scene([text({ id: 't', text: 'Hello', size: 48, fill: '#ffffff', x: 200, y: 100 })]);
    const op = textOp(ir, 't');
    if (op === undefined) throw new Error('no op');
    const ink = op.data.ink;
    if (ink === null) throw new Error('no ink');
    const box = inkBox(await renderRgba(ir), W, 0);
    if (box === null) throw new Error('nothing drawn');
    expect(box.l).toBeGreaterThanOrEqual(Math.floor(200 + ink.x));
    expect(box.r).toBeLessThanOrEqual(Math.ceil(200 + ink.x + ink.width));
    expect(box.t).toBeGreaterThanOrEqual(Math.floor(100 + ink.y));
    expect(box.b).toBeLessThanOrEqual(Math.ceil(100 + ink.y + ink.height));
    // Centered: the box is around (200, 100).
    expect(op.data.box.x + op.data.box.width / 2).toBeCloseTo(0, 6);
    expect(op.data.box.y + op.data.box.height / 2).toBeCloseTo(0, 6);
  });

  it('anchors the box: anchorX 0 puts its left edge at the origin', () => {
    const ir = scene([text({ id: 't', text: 'Left', anchorX: 0, anchorY: 0, x: 10, y: 10 })]);
    expect(textOp(ir, 't')?.data.box).toMatchObject({ x: 0, y: 0 });
  });

  it('applies node opacity as one layer, and fills with gradients', async () => {
    const solid = await renderRgba(scene([text({ text: 'Fade', size: 80, fill: '#ffffff', x: 200, y: 100 })]));
    const half = await renderRgba(
      scene([text({ text: 'Fade', size: 80, fill: '#ffffff', opacity: 0.5, x: 200, y: 100 })]),
    );
    expect(inkSum(half) / inkSum(solid)).toBeCloseTo(0.5, 1);
    const gradient = {
      type: 'linear' as const,
      from: [-100, 0] as [number, number],
      to: [100, 0] as [number, number],
      stops: [
        { offset: 0, color: '#ff0000' },
        { offset: 1, color: '#0000ff' },
      ],
    };
    const rgba = await renderRgba(
      scene([text({ text: 'MMMMMM', size: 80, weight: 900, fill: gradient, x: 200, y: 100 })]),
    );
    const box = inkBox(rgba, W);
    if (box === null) throw new Error('nothing drawn');
    const row = Math.round((box.t + box.b) / 2);
    const red = (x: number) => rgba[(row * W + x) * 4] as number;
    const blue = (x: number) => rgba[(row * W + x) * 4 + 2] as number;
    let left = box.l;
    while (rgba[(row * W + left) * 4 + 3] !== 255) left++;
    let right = box.r - 1;
    while (rgba[(row * W + right) * 4 + 3] !== 255) right--;
    expect(red(left)).toBeGreaterThan(blue(left));
    expect(blue(right)).toBeGreaterThan(red(right));
  });

  it('strokes outlines over the fill', async () => {
    const plain = await renderRgba(
      scene([text({ text: 'Outline', size: 64, fill: null, stroke: '#ffffff', strokeWidth: 3, x: 200, y: 100 })]),
    );
    expect(inkSum(plain)).toBeGreaterThan(0);
    const filled = await renderRgba(scene([text({ text: 'Outline', size: 64, fill: '#ffffff', x: 200, y: 100 })]));
    expect(diff(plain, filled).count).toBeGreaterThan(0);
  });

  it('draws nothing for blank text', () => {
    expect(textOp(scene([text({ id: 't', text: '  \n ' })]), 't')).toBeUndefined();
  });
});

describe('kinetic text', () => {
  const words = (progress: number | ReturnType<typeof tween>) =>
    scene(
      [
        text({
          id: 't',
          text: 'Words rise into place',
          size: 40,
          fill: '#ffffff',
          x: 200,
          y: 100,
          kinetic: { by: 'word', from: { opacity: 0, y: 30 }, stagger: 0.5 },
          progress,
        }),
      ],
      { duration: 1 },
    );

  it('draws nothing at progress 0, and exactly the static text at progress 1', async () => {
    expect(textOp(words(0), 't')).toBeUndefined();
    const done = await renderRgba(words(1));
    const plain = await renderRgba(
      scene([text({ text: 'Words rise into place', size: 40, fill: '#ffffff', x: 200, y: 100 })]),
    );
    expect(diff(done, plain)).toEqual({ count: 0, max: 0 });
    expect(textOp(words(1), 't')?.data.mode).toBe('static');
  });

  it('moves and fades words on their way in', async () => {
    const op = textOp(words(0.4), 't');
    expect(op?.data.mode).toBe('units');
    const units = op?.data.units ?? [];
    expect(units.length).toBeGreaterThan(0);
    expect(units.length).toBeLessThan(4);
    // Earlier words are further along: lower offset and higher opacity.
    for (let i = 1; i < units.length; i++) {
      expect(units[i]?.o).toBeLessThanOrEqual(units[i - 1]?.o ?? 1);
      expect(units[i]?.m[5]).toBeGreaterThanOrEqual(units[i - 1]?.m[5] ?? 0);
    }
    const mid = await renderRgba(words(0.4));
    expect(inkSum(mid)).toBeGreaterThan(0);
    expect(inkSum(mid)).toBeLessThan(inkSum(await renderRgba(words(1))));
  });

  it('reveals Arabic letters through a mask, starting from the right', async () => {
    const ir = scene([
      text({
        id: 'ar',
        text: 'حركة تنطق مع كل كلمة',
        font: 'Noto Naskh Arabic',
        size: 40,
        fill: '#ffffff',
        x: 200,
        y: 100,
        kinetic: { by: 'grapheme', stagger: 0.2 },
        progress: 0.45,
      }),
    ]);
    expect(textOp(ir, 'ar')?.data.mode).toBe('mask');
    const half = inkBox(await renderRgba(ir), W);
    const full = inkBox(
      await renderRgba(
        scene([
          text({ text: 'حركة تنطق مع كل كلمة', font: 'Noto Naskh Arabic', size: 40, fill: '#ffffff', x: 200, y: 100 }),
        ]),
      ),
      W,
    );
    if (half === null || full === null) throw new Error('nothing drawn');
    expect(half.r).toBeGreaterThan(full.r - 3);
    expect(half.l).toBeGreaterThan(full.l + 40);
  });

  it('renders the same bytes twice and in any frame order', async () => {
    const ir = scene(
      [
        text({
          id: 'a',
          text: 'Motion that lands',
          size: 36,
          fill: '#fff',
          x: 200,
          y: 60,
          kinetic: { by: 'grapheme', from: { y: 20, scale: 0.5 } },
          progress: tween(0, 1, { duration: 1 }),
        }),
        text({
          id: 'b',
          text: 'حركة تنطق مع كل كلمة',
          font: 'Noto Kufi Arabic',
          size: 30,
          fill: '#fde68a',
          x: 200,
          y: 140,
          kinetic: { by: 'grapheme' },
          progress: tween(0, 1, { duration: 1 }),
        }),
      ],
      { duration: 1 },
    );
    const hashes = async (frames: number[]) => {
      const renderer = await createFrameRenderer(ir, { background: '#000' });
      const out: Record<number, string> = {};
      for (const f of frames) out[f] = frameHash(renderer.render(f));
      renderer.dispose();
      return out;
    };
    const frames = [0, 7, 15, 22, 29];
    const forward = await hashes(frames);
    expect(await hashes([...frames].reverse())).toEqual(forward);
    expect(new Set(Object.values(forward)).size).toBe(frames.length);
  });
});
