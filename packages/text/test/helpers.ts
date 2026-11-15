import { type Composition, type CustomOp, composition, evaluate, type NodeSpec } from '@omni/core';
import { createFrameRenderer, type FrameRendererOptions } from '@omni/render';
import type { TextOpData } from '../src/index.ts';

/** A one-scene composition from node specs. */
export function scene(
  children: NodeSpec[],
  extra: { width?: number; height?: number; duration?: number } = {},
): Composition {
  return composition({
    id: 'text-test',
    width: extra.width ?? 400,
    height: extra.height ?? 200,
    fps: 30,
    duration: extra.duration ?? 1,
    children,
  });
}

/** The text op of a node at time t, or undefined when it draws nothing. */
export function textOp(ir: Composition, id: string, t = 0): (CustomOp & { data: TextOpData }) | undefined {
  const op = evaluate(ir, t).ops.find((o) => o.id === id && o.op === 'custom');
  return op as (CustomOp & { data: TextOpData }) | undefined;
}

/** Render one frame: unpremultiplied RGBA, transparent background, no layer cache by default. */
export async function renderRgba(ir: Composition, frame = 0, options: FrameRendererOptions = {}): Promise<Uint8Array> {
  const renderer = await createFrameRenderer(ir, { background: null, layerCache: false, ...options });
  try {
    return renderer.render(frame).slice();
  } finally {
    renderer.dispose();
  }
}

/** Sum of alpha over the frame: how much ink was drawn. */
export function inkSum(rgba: Uint8Array): number {
  let sum = 0;
  for (let i = 3; i < rgba.length; i += 4) sum += rgba[i] as number;
  return sum;
}

/** The bounding box of pixels with alpha above a threshold, or null. */
export function inkBox(
  rgba: Uint8Array,
  width: number,
  threshold = 16,
): { l: number; t: number; r: number; b: number } | null {
  const height = rgba.length / 4 / width;
  let l = width;
  let t = height;
  let r = -1;
  let b = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((rgba[(y * width + x) * 4 + 3] as number) <= threshold) continue;
      if (x < l) l = x;
      if (x > r) r = x;
      if (y < t) t = y;
      if (y > b) b = y;
    }
  }
  return r < 0 ? null : { l, t, r: r + 1, b: b + 1 };
}

/** Number of bytes that differ between two frames, and the largest difference. */
export function diff(a: Uint8Array, b: Uint8Array): { count: number; max: number } {
  let count = 0;
  let max = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs((a[i] as number) - (b[i] as number));
    if (d > 0) {
      count++;
      if (d > max) max = d;
    }
  }
  return { count, max };
}
