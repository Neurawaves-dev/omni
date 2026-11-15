import { type Composition, composition, ellipse, group, type NodeSpec, rect } from '@omni/core';
import { createFrameRenderer, type FrameRendererOptions, frameHash } from '@omni/render';
import '../src/index.ts';

export const W = 160;
export const H = 90;

/** A composition of `children` on a transparent canvas, 10 fps, 2 s. */
export function scene(
  children: NodeSpec[],
  assets: Composition['assets'] = {},
  size: [number, number] = [W, H],
): Composition {
  return composition({ id: 'test', width: size[0], height: size[1], fps: 10, duration: 2, assets, children });
}

/** A dark blue panel with a yellow disc and a red box: something with edges, colors and empty space. */
export function art(id = 'art', size: [number, number] = [W, H]): NodeSpec {
  const [w, h] = size;
  return group({
    id,
    children: [
      rect({ id: `${id}-bg`, x: w / 2, y: h / 2, width: w, height: h, fill: '#203060' }),
      ellipse({ id: `${id}-sun`, x: w * 0.3, y: h / 2, width: h * 0.5, height: h * 0.5, fill: '#ffd060' }),
      rect({ id: `${id}-box`, x: w * 0.7, y: h / 2, width: h * 0.4, height: h * 0.4, radius: 6, fill: '#ff5070' }),
    ],
  });
}

/** A solid panel the size of the frame. */
export function panel(id: string, fill: string, size: [number, number] = [W, H]): NodeSpec {
  return rect({ id, x: size[0] / 2, y: size[1] / 2, width: size[0], height: size[1], fill });
}

export type Rendered = { rgba: Uint8Array; width: number; height: number; hash: string };

/** Render one frame with a fresh renderer. The returned pixels are a copy. */
export async function renderFrame(ir: Composition, frame = 0, options: FrameRendererOptions = {}): Promise<Rendered> {
  const renderer = await createFrameRenderer(ir, { background: null, ...options });
  try {
    const rgba = new Uint8Array(renderer.render(frame));
    return { rgba, width: renderer.width, height: renderer.height, hash: frameHash(rgba) };
  } finally {
    renderer.dispose();
  }
}

/** The RGBA of the pixel at x, y. */
export function pixel(r: Rendered, x: number, y: number): [number, number, number, number] {
  const i = (Math.round(y) * r.width + Math.round(x)) * 4;
  return [r.rgba[i] as number, r.rgba[i + 1] as number, r.rgba[i + 2] as number, r.rgba[i + 3] as number];
}

/** The largest per-channel difference between two renders of equal size. */
export function maxDiff(a: Rendered, b: Rendered): number {
  let max = 0;
  for (let i = 0; i < a.rgba.length; i++) max = Math.max(max, Math.abs((a.rgba[i] as number) - (b.rgba[i] as number)));
  return max;
}

/** How many pixels differ at all. */
export function diffCount(a: Rendered, b: Rendered): number {
  let n = 0;
  for (let i = 0; i < a.rgba.length; i += 4) {
    if (
      a.rgba[i] !== b.rgba[i] ||
      a.rgba[i + 1] !== b.rgba[i + 1] ||
      a.rgba[i + 2] !== b.rgba[i + 2] ||
      a.rgba[i + 3] !== b.rgba[i + 3]
    )
      n++;
  }
  return n;
}
