import { group, rect } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { art, diffCount, H, maxDiff, panel, pixel, renderFrame, scene, W } from '../../test/helpers.ts';
import { adjust, blur, chromaKey, fx, glow, grain, lutGrade, vignette } from '../api.ts';
import { lutAsset } from '../lut.ts';
import { effectNames, registerEffect } from './registry.ts';

const plain = () => renderFrame(scene([art()]));

describe('built-in effects', () => {
  it('registers every effect as fx.* and adjust.* node types', () => {
    expect(effectNames()).toEqual(['blur', 'chroma-key', 'glow', 'grain', 'lut', 'vignette']);
  });

  it('grain adds noise that changes with the phase, and does nothing at amount 0', async () => {
    const base = await plain();
    const none = await renderFrame(scene([grain({ amount: 0, phase: 0, children: [art()] })]));
    expect(none.hash).toBe(base.hash);
    const a = await renderFrame(scene([grain({ amount: 0.3, phase: 1, children: [art()] })]));
    const b = await renderFrame(scene([grain({ amount: 0.3, phase: 2, children: [art()] })]));
    const colors = new Set<string>();
    for (let y = 2; y < 18; y++) for (let x = 2; x < 18; x++) colors.add(pixel(a, x, y).join());
    expect(colors.size).toBeGreaterThan(40);
    expect(diffCount(a, b)).toBeGreaterThan(W * H * 0.8);
    expect(a.hash).not.toBe(b.hash);
  });

  it('grain moves with the frame by default and holds still with a fixed phase', async () => {
    const ir = scene([grain({ amount: 0.2, children: [art()] })]);
    const f1 = await renderFrame(ir, 1);
    const f2 = await renderFrame(ir, 2);
    expect(f1.hash).not.toBe(f2.hash);
    const still = scene([grain({ amount: 0.2, phase: 4, children: [art()] })]);
    expect((await renderFrame(still, 1)).hash).toBe((await renderFrame(still, 2)).hash);
  });

  it('vignette leaves the center alone and darkens the corners, over empty space too', async () => {
    const r = await renderFrame(scene([art(), vignette({ amount: 1, radius: 0.3, softness: 0.4 })]));
    const base = await plain();
    expect(pixel(r, W / 2, H / 2)).toEqual(pixel(base, W / 2, H / 2));
    expect(pixel(r, 1, 1)[0]).toBeLessThan(pixel(base, 1, 1)[0]);
    const empty = await renderFrame(scene([vignette({ amount: 1, radius: 0, softness: 0.1, color: '#ff0000' })]));
    expect(pixel(empty, 1, 1)[3]).toBeGreaterThan(200);
    expect(pixel(empty, 1, 1)[0]).toBeGreaterThan(200);
  });

  it('blur spreads edges, grows past the content and is the identity at radius 0', async () => {
    const base = await plain();
    expect((await renderFrame(scene([blur({ radius: 0, children: [art()] })]))).hash).toBe(base.hash);
    const r = await renderFrame(scene([blur({ radius: 4, children: [art()] })]));
    // The sun's edge at x = 48 - 22: a pixel just inside is now a mix of the sun and the background.
    const edge = pixel(r, W * 0.3 + H * 0.25 - 2, H / 2);
    expect(edge[0]).toBeGreaterThan(0x20);
    expect(edge[0]).toBeLessThan(0xff);
    const lone = await renderFrame(
      scene([
        blur({ radius: 6, children: [rect({ id: 'dot', x: 80, y: 45, width: 20, height: 20, fill: '#ffffff' })] }),
      ]),
    );
    expect(pixel(lone, 80 + 10 + 4, 45)[3]).toBeGreaterThan(10);
  });

  it('glow brightens around bright parts and leaves dark areas alone', async () => {
    const base = await plain();
    const r = await renderFrame(scene([glow({ radius: 5, intensity: 1, threshold: 0.5, children: [art()] })]));
    // Next to the yellow disc the blue panel picks up light; far from it, nothing changes.
    const near = pixel(r, W * 0.3 + H * 0.25 + 3, H / 2);
    const nearBase = pixel(base, W * 0.3 + H * 0.25 + 3, H / 2);
    expect(near[0] + near[1]).toBeGreaterThan(nearBase[0] + nearBase[1]);
    expect(pixel(r, 2, 2)).toEqual(pixel(base, 2, 2));
  });

  it('lut grading maps colors through a .cube file and mixes by intensity', async () => {
    const swap = lutAsset(cube(9, (r, g, b) => [b, g, r]));
    const identity = lutAsset(cube(9, (r, g, b) => [r, g, b]));
    const base = await plain();
    const ir = (asset: string, intensity = 1) =>
      scene([lutGrade({ lut: asset, intensity, children: [art()] })], { swap, identity });
    const swapped = await renderFrame(ir('swap'));
    const sun = pixel(swapped, W * 0.3, H / 2);
    expect(sun[0]).toBeLessThan(0x80);
    expect(sun[2]).toBeGreaterThan(0xc0);
    const same = await renderFrame(ir('identity'));
    expect(maxDiff(same, base)).toBeLessThanOrEqual(2);
    const half = pixel(await renderFrame(ir('swap', 0.5)), W * 0.3, H / 2);
    expect(half[0]).toBeGreaterThan(sun[0]);
    expect(half[0]).toBeLessThan(0xff);
  });

  it('chroma key removes the key color with a soft edge and keeps the rest', async () => {
    const r = await renderFrame(
      scene([chromaKey({ key: '#203060', similarity: 0.1, smoothness: 0.05, children: [art()] })]),
    );
    expect(pixel(r, 2, 2)[3]).toBe(0);
    expect(pixel(r, W * 0.3, H / 2)[3]).toBe(255);
    expect(pixel(r, W * 0.7, H / 2)[3]).toBe(255);
  });

  it('an effect node clips to its clip shape and fades with its opacity', async () => {
    const full = await renderFrame(scene([blur({ radius: 6, children: [art()] })]));
    const clipped = await renderFrame(
      scene([blur({ radius: 6, clip: { shape: 'rect', x: 0, y: 0, width: 40, height: H }, children: [art()] })]),
    );
    expect(pixel(clipped, 100, 45)[3]).toBe(0);
    expect(pixel(clipped, 20, 45)).toEqual(pixel(full, 20, 45));
    const faded = await renderFrame(scene([blur({ radius: 0, opacity: 0.5, children: [panel('p', '#ffffff')] })]));
    expect(pixel(faded, 80, 45)[3]).toBeGreaterThan(120);
    expect(pixel(faded, 80, 45)[3]).toBeLessThan(135);
  });
});

describe('adjustment layers', () => {
  it('applies to everything before it in the parent and not to what comes after', async () => {
    const lateBox = rect({ id: 'late', x: 20, y: 70, width: 30, height: 14, fill: '#ffffff' });
    const r = await renderFrame(
      scene([group({ id: 'stack', children: [art(), adjust('blur', { radius: 5 }), lateBox] })]),
    );
    const base = await plain();
    expect(maxDiff(r, base)).toBeGreaterThan(30);
    expect(pixel(r, 20, 70)).toEqual([255, 255, 255, 255]);
    // The earlier art is blurred: the sun's hard edge is gone.
    const edge = pixel(r, W * 0.3 + H * 0.25 - 1, H / 2);
    expect(edge).not.toEqual(pixel(base, W * 0.3 + H * 0.25 - 1, H / 2));
  });

  it('limits the effect to its region and mixes it in by opacity', async () => {
    const stack = (extra: object) =>
      scene([group({ id: 'stack', children: [art(), adjust('lut', { lut: 'swap', ...extra })] })], {
        swap: lutAsset(cube(9, (r, g, b) => [b, g, r])),
      });
    const base = await plain();
    const region = await renderFrame(stack({ region: { shape: 'rect', x: 0, y: 0, width: W / 2, height: H } }));
    expect(pixel(region, W * 0.3, H / 2)[2]).toBeGreaterThan(0xc0);
    expect(pixel(region, W * 0.7, H / 2)).toEqual(pixel(base, W * 0.7, H / 2));
    const half = await renderFrame(stack({ opacity: 0.5 }));
    const sun = pixel(half, W * 0.3, H / 2);
    expect(sun[0]).toBeGreaterThan(0x50);
    expect(sun[0]).toBeLessThan(0xe0);
    const off = await renderFrame(stack({ opacity: 0.001 }));
    expect(maxDiff(off, base)).toBeLessThanOrEqual(2);
  });

  it('a region over translucent content keeps what lies under the parent', async () => {
    const veil = rect({ id: 'veil', x: W / 2, y: H / 2, width: W, height: H, fill: '#ff000080' });
    const r = await renderFrame(
      scene([
        panel('under', '#00ff00'),
        group({
          id: 'top',
          children: [
            veil,
            adjust('blur', { radius: 0, region: { shape: 'rect', x: 0, y: 0, width: W / 2, height: H } }),
          ],
        }),
      ]),
    );
    expect(pixel(r, W * 0.25, H / 2)).toEqual(pixel(r, W * 0.75, H / 2));
    expect(pixel(r, W * 0.25, H / 2)[1]).toBeGreaterThan(100);
  });

  it('grain as the last layer of a scene grains the whole picture', async () => {
    const r = await renderFrame(scene([art(), adjust('grain', { amount: 0.25, phase: 3 })]));
    const colors = new Set<string>();
    for (let y = 2; y < 18; y++) for (let x = 2; x < 18; x++) colors.add(pixel(r, x, y).join());
    expect(colors.size).toBeGreaterThan(40);
  });
});

describe('custom effects', () => {
  it('registerEffect makes fx.<name> and adjust.<name> with props from the uniforms', async () => {
    registerEffect({
      name: 'test-tint',
      uniforms: {
        strength: { type: 'float', default: 0.5, min: 0, max: 1 },
        tint: { type: 'color', default: '#ff0000' },
      },
      sksl: `
        uniform shader src;
        uniform float strength;
        uniform half4 tint;
        half4 main(float2 xy) {
          half4 c = src.eval(xy);
          return half4(mix(c.rgb, tint.rgb * c.a, half(strength)), c.a);
        }`,
    });
    const r = await renderFrame(scene([fx('test-tint', { strength: 1, tint: '#00ff00', children: [art()] })]));
    expect(pixel(r, 2, 2)).toEqual([0, 255, 0, 255]);
    const a = await renderFrame(scene([art(), adjust('test-tint', { strength: 1, tint: '#0000ff' })]));
    expect(pixel(a, 2, 2)).toEqual([0, 0, 255, 255]);
  });

  it('rejects bad names, common-prop uniforms and a program without src', () => {
    const base = { sksl: 'uniform shader src; half4 main(float2 xy) { return src.eval(xy); }' };
    expect(() => registerEffect({ name: 'Bad Name', uniforms: {}, ...base })).toThrowError(/not valid/);
    expect(() =>
      registerEffect({ name: 'bad-uniform', uniforms: { opacity: { type: 'float', default: 1 } }, ...base }),
    ).toThrowError(/common prop/);
    expect(() =>
      registerEffect({ name: 'no-src', uniforms: {}, sksl: 'half4 main(float2 xy) { return half4(1); }' }),
    ).toThrowError(/uniform shader src/);
    expect(() => registerEffect({ name: 'grain', uniforms: {}, ...base })).toThrowError(/already registered/);
  });

  it('reports SkSL compile errors with the compiler output', async () => {
    registerEffect({
      name: 'test-broken',
      uniforms: {},
      sksl: 'uniform shader src; half4 main(float2 xy) { return nope; }',
    });
    await expect(renderFrame(scene([fx('test-broken', { children: [art()] })]))).rejects.toMatchObject({
      code: 'OMNI_VECTOR_BAD_SHADER',
    });
  });
});

function cube(size: number, grade: (r: number, g: number, b: number) => [number, number, number]): string {
  const lines = [`LUT_3D_SIZE ${size}`];
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) lines.push(grade(r / (size - 1), g / (size - 1), b / (size - 1)).join(' '));
    }
  }
  return `${lines.join('\n')}\n`;
}
