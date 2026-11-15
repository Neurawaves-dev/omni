/**
 * Re-record golden frame hashes. Only do this after looking at the frames
 * (render a frame sheet) and deciding the change is intended.
 *
 * Run: pnpm -F @omni/examples golden:update
 */
import { fileURLToPath } from 'node:url';
import shapes from '../spine/shapes.ts';
import { GOLDEN_FRAMES, goldenPath, hashFrames, writeGolden } from './golden.ts';

const spine = fileURLToPath(new URL('../spine/', import.meta.url));
writeGolden('spine-shapes', await hashFrames(shapes, GOLDEN_FRAMES, spine));
process.stdout.write(`Wrote ${goldenPath('spine-shapes')}\n`);
