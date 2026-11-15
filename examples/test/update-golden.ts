/**
 * Re-record golden frame hashes. Only do this after looking at the frames
 * (render a frame sheet) and deciding the change is intended.
 *
 * Run: pnpm -F @omni/examples golden:update [shapes] [type]   (default: every scene)
 */
import { fileURLToPath } from 'node:url';
import type { Composition } from '@omni/core';
import shapes from '../spine/shapes.ts';
import type from '../spine/type.ts';
import { GOLDEN_FRAMES, goldenPath, hashFrames, TYPE_FRAMES, writeGolden } from './golden.ts';

const spine = fileURLToPath(new URL('../spine/', import.meta.url));
const scenes: Record<string, [string, Composition, number[]]> = {
  shapes: ['spine-shapes', shapes, GOLDEN_FRAMES],
  type: ['spine-type', type, TYPE_FRAMES],
};
const wanted = process.argv.slice(2);
for (const [key, [name, scene, frames]] of Object.entries(scenes)) {
  if (wanted.length > 0 && !wanted.includes(key)) continue;
  writeGolden(name, await hashFrames(scene, frames, spine));
  process.stdout.write(`Wrote ${goldenPath(name)}\n`);
}
