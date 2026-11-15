import { composition, group } from '@omni/core';
import { withPurityGuard } from '@omni/core/test-utils';
import { createFrameRenderer, frameHash } from '@omni/render';
import { describe, expect, it } from 'vitest';
import { diffCount, pixel, renderFrame, scene } from '../test/helpers.ts';
import { draw } from './draw.ts';

const SKSL = `
uniform float2 size;
uniform float shift;
half4 main(float2 xy) {
  float2 uv = xy / size;
  return half4(half(fract(uv.x + shift)), half(uv.y), 0.5, 1.0);
}`;

describe('draw node', () => {
  it('runs the paint function against the canvas in local space, clipped to its bounds', async () => {
    const ir = scene([
      draw({
        id: 'dot',
        x: 80,
        y: 45,
        bounds: { width: 60, height: 40 },
        paint: (canvas, { ck }) => {
          const paint = new ck.Paint();
          paint.setColor(ck.Color4f(1, 0, 0, 1));
          canvas.drawRect(ck.LTRBRect(-100, -100, 100, 100), paint);
          paint.delete();
        },
      }),
    ]);
    const r = await renderFrame(ir);
    expect(pixel(r, 80, 45)).toEqual([255, 0, 0, 255]);
    expect(pixel(r, 80 + 29, 45)).toEqual([255, 0, 0, 255]);
    expect(pixel(r, 80 + 31, 45)[3]).toBe(0);
    expect(pixel(r, 80, 45 - 21)[3]).toBe(0);
  });

  it('draws a runtime shader built with ctx.shader, driven by deps', async () => {
    const ir = (shift: number) =>
      scene([
        draw({
          id: 'sh',
          bounds: { x: 0, y: 0, width: 160, height: 90 },
          deps: { shift },
          paint: (canvas, ctx) => {
            const paint = new ctx.ck.Paint();
            const shift = (ctx.deps as { shift: number }).shift;
            const shader = ctx.shader(SKSL, { size: [160, 90], shift });
            paint.setShader(shader);
            canvas.drawRect(ctx.ck.LTRBRect(0, 0, 160, 90), paint);
            shader.delete();
            paint.delete();
          },
        }),
      ]);
    const a = await renderFrame(ir(0));
    const b = await renderFrame(ir(0.5));
    expect(pixel(a, 0, 0)[0]).toBeLessThan(5);
    expect(pixel(a, 159, 0)[0]).toBeGreaterThan(250);
    expect(pixel(b, 0, 0)[0]).toBeGreaterThan(120);
    expect(diffCount(a, b)).toBeGreaterThan(10000);
  });

  it('follows the node transform, opacity, blend mode and a group clip', async () => {
    const make = (props: object) =>
      scene([
        group({
          id: 'g',
          children: [
            draw({
              id: 'sq',
              bounds: { width: 20, height: 20 },
              paint: (canvas, { ck }) => {
                const paint = new ck.Paint();
                paint.setColor(ck.Color4f(0, 1, 0, 1));
                canvas.drawRect(ck.LTRBRect(-50, -50, 50, 50), paint);
                paint.delete();
              },
              ...props,
            }),
          ],
        }),
      ]);
    const moved = await renderFrame(make({ x: 100, y: 30, scale: 2, rotation: 0 }));
    expect(pixel(moved, 100, 30)).toEqual([0, 255, 0, 255]);
    expect(pixel(moved, 100 + 19, 30 + 19)).toEqual([0, 255, 0, 255]);
    expect(pixel(moved, 100 + 22, 30)[3]).toBe(0);
    const faded = await renderFrame(make({ x: 50, y: 50, opacity: 0.5 }));
    expect(pixel(faded, 50, 50)[3]).toBeGreaterThan(120);
    expect(pixel(faded, 50, 50)[3]).toBeLessThan(135);
    const turned = await renderFrame(make({ x: 80, y: 45, rotation: 45, scale: 2 }));
    // A 20 px square scaled 2x and turned 45 degrees reaches 28 px along an axis.
    expect(pixel(turned, 80 + 26, 45)[1]).toBeGreaterThan(200);
    expect(pixel(turned, 80 + 33, 45)[3]).toBe(0);
  });

  it('runs paint once per distinct deps and draws the same bytes cached or not', async () => {
    let calls = 0;
    const ir = composition({
      id: 'cache',
      width: 160,
      height: 90,
      fps: 10,
      duration: 3,
      children: [
        draw({
          id: 'counted',
          x: 80,
          y: 45,
          bounds: { width: 100, height: 60 },
          // Changes every 10 frames: frames 0 to 9 share a value.
          deps: ({ frame }) => ({ step: Math.floor(frame / 10) }),
          paint: (canvas, { ck, deps }) => {
            calls++;
            const paint = new ck.Paint();
            paint.setColor(ck.Color4f(((deps as { step: number }).step + 1) / 4, 0.4, 0.2, 1));
            canvas.drawRect(ck.LTRBRect(-40, -20, 40, 20), paint);
            paint.delete();
          },
        }),
      ],
    });
    const renderer = await createFrameRenderer(ir, { background: null });
    try {
      const hashes: string[] = [];
      for (const f of [0, 1, 2, 9, 3]) hashes.push(frameHash(renderer.render(f)));
      expect(new Set(hashes).size).toBe(1);
      expect(calls).toBe(1);
      const next = frameHash(renderer.render(10));
      expect(next).not.toBe(hashes[0]);
      expect(calls).toBe(2);
      renderer.render(5);
      expect(calls).toBe(2);
      const warm = frameHash(renderer.render(12));
      expect(warm).toBe(next);
    } finally {
      renderer.dispose();
    }
    // A fresh renderer has an empty cache and must produce the same bytes.
    calls = 0;
    const cold = await renderFrame(ir, 10);
    expect(cold.hash).toBe(frameHash(await renderFrameBytes(ir, 10)));
    expect(calls).toBeGreaterThan(0);
  });

  it('runs paint under the purity guard', async () => {
    const bad = (use: () => unknown) =>
      scene([draw({ id: 'impure', bounds: { width: 10, height: 10 }, paint: () => void use() })]);
    for (const [name, fn] of [
      ['Math.random', () => Math.random()],
      ['Date.now', () => Date.now()],
      ['setTimeout', () => setTimeout(() => {}, 0)],
    ] as const) {
      await expect(renderFrame(bad(fn)), name).rejects.toMatchObject({ code: 'OMNI_CORE_IMPURE' });
    }
  });

  it('wraps a throwing paint in OMNI_VECTOR_DRAW_FAILED and tells when a paint is not bound', async () => {
    const boom = scene([
      draw({
        id: 'boom',
        bounds: { width: 10, height: 10 },
        paint: () => {
          throw new Error('nope');
        },
      }),
    ]);
    await expect(renderFrame(boom)).rejects.toMatchObject({ code: 'OMNI_VECTOR_DRAW_FAILED' });
    const unbound = JSON.parse(
      JSON.stringify(scene([draw({ id: 'ghost', bounds: { width: 10, height: 10 }, paint: () => {} })])),
    );
    unbound.nodes.ghost.props.paint = 'ghost:0000000000000000';
    const { parse, serialize } = await import('@omni/core');
    await expect(renderFrame(parse(serialize(unbound)))).rejects.toMatchObject({ code: 'OMNI_VECTOR_DRAW_UNBOUND' });
  });
});

async function renderFrameBytes(ir: ReturnType<typeof scene>, frame: number): Promise<Uint8Array> {
  const r = await createFrameRenderer(ir, { background: null });
  try {
    return withPurityGuard(() => new Uint8Array(r.render(frame)));
  } finally {
    r.dispose();
  }
}
