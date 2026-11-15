import { type Composition, composition, type NodeSpec } from '@omni/core';
import { createFrameRenderer, type FrameRendererOptions } from '../src/index.ts';

export type Pixels = {
  rgba: Uint8Array;
  width: number;
  height: number;
  /** [r, g, b, a] at integer pixel (x, y). */
  at(x: number, y: number): [number, number, number, number];
};

export function pixels(rgba: Uint8Array, width: number, height: number): Pixels {
  return {
    rgba,
    width,
    height,
    at(x, y) {
      const i = (y * width + x) * 4;
      return [rgba[i] as number, rgba[i + 1] as number, rgba[i + 2] as number, rgba[i + 3] as number];
    },
  };
}

/** A small one-frame composition from node specs. */
export function scene(
  children: NodeSpec[],
  extra: { width?: number; height?: number; duration?: number } = {},
): Composition {
  return composition({
    id: 'test',
    width: extra.width ?? 100,
    height: extra.height ?? 100,
    fps: 30,
    duration: extra.duration ?? 1,
    children,
  });
}

/** Render one frame of a composition (default: frame 0, transparent background, no layer cache). */
export async function renderFrame(ir: Composition, frame = 0, options: FrameRendererOptions = {}): Promise<Pixels> {
  const renderer = await createFrameRenderer(ir, { background: null, layerCache: false, ...options });
  try {
    const rgba = renderer.render(frame).slice();
    return pixels(rgba, renderer.width, renderer.height);
  } finally {
    renderer.dispose();
  }
}

/** Channel values within `tolerance` of each other. */
export function near(actual: readonly number[], expected: readonly number[], tolerance = 1): boolean {
  return (
    actual.length === expected.length && actual.every((v, i) => Math.abs(v - (expected[i] as number)) <= tolerance)
  );
}
