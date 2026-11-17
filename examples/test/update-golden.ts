/**
 * Re-record golden frame hashes. Only do this after looking at the frames
 * (render a frame sheet) and deciding the change is intended.
 *
 * Run: pnpm -F @omni/examples golden:update [shapes] [type] [layout] [layout-vertical] [vector] [math] [themes-clay] [themes-terminal]   (default: every scene)
 */
import { fileURLToPath } from 'node:url';
import type { Composition } from '@omni/core';
import layout, { vertical } from '../spine/layout.ts';
import math from '../spine/math.ts';
import shapes from '../spine/shapes.ts';
import { themeScene } from '../spine/themes.ts';
import type from '../spine/type.ts';
import vector from '../spine/vector.ts';
import {
  GOLDEN_FRAMES,
  GOLDEN_THEMES,
  goldenPath,
  hashFrames,
  LAYOUT_FRAMES,
  MATH_FRAMES,
  THEME_FRAMES,
  TYPE_FRAMES,
  VECTOR_FRAMES,
  writeGolden,
} from './golden.ts';

const spine = fileURLToPath(new URL('../spine/', import.meta.url));
const scenes: Record<string, [string, Composition, number[]]> = {
  shapes: ['spine-shapes', shapes, GOLDEN_FRAMES],
  type: ['spine-type', type, TYPE_FRAMES],
  layout: ['spine-layout', layout, LAYOUT_FRAMES],
  'layout-vertical': ['spine-layout-vertical', vertical, LAYOUT_FRAMES],
  vector: ['spine-vector', vector, VECTOR_FRAMES],
  math: ['spine-math', math, MATH_FRAMES],
  ...Object.fromEntries(
    GOLDEN_THEMES.map((id) => [
      `themes-${id}`,
      [`spine-themes-${id}`, themeScene(id), THEME_FRAMES] as [string, Composition, number[]],
    ]),
  ),
};
const wanted = process.argv.slice(2);
for (const [key, [name, scene, frames]] of Object.entries(scenes)) {
  if (wanted.length > 0 && !wanted.includes(key)) continue;
  writeGolden(name, await hashFrames(scene, frames, spine));
  process.stdout.write(`Wrote ${goldenPath(name)}\n`);
}
