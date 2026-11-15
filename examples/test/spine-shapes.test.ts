/**
 * Golden test for the reference scene examples/spine/shapes.ts: frames 0, 75,
 * 150 and 299 hash to the committed values, and a second render (fresh
 * renderer, frames in reverse order) gives byte-identical frames (P1).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { makeTile, TILE_PATH } from '../spine/make-tile.ts';
import shapes, { TILE_SHA256 } from '../spine/shapes.ts';
import { environment, GOLDEN_FRAMES, hashFrames, readGolden } from './golden.ts';

const SPINE = fileURLToPath(new URL('../spine/', import.meta.url));

describe('reference scene spine/shapes', () => {
  it('is 10 s at 1080p30 with the generated image asset', () => {
    expect(shapes).toMatchObject({ width: 1920, height: 1080, fps: { num: 30, den: 1 }, durationFrames: 300 });
    expect(shapes.assets.tile?.sha256).toBe(TILE_SHA256);
  });

  it('commits the exact tile the generator script makes', async () => {
    const committed = readFileSync(TILE_PATH);
    expect(createHash('sha256').update(committed).digest('hex')).toBe(TILE_SHA256);
    const generated = await makeTile();
    expect(createHash('sha256').update(generated).digest('hex')).toBe(TILE_SHA256);
  });

  it('matches the golden frame hashes, and renders them identically twice', async () => {
    const golden = readGolden('spine-shapes');
    const first = await hashFrames(shapes, GOLDEN_FRAMES, SPINE);
    const second = await hashFrames(shapes, [...GOLDEN_FRAMES].reverse(), SPINE);
    expect(second).toEqual(first);
    const recorded = JSON.stringify(golden.recordedWith);
    const now = JSON.stringify(environment());
    for (const frame of GOLDEN_FRAMES) {
      expect(first[String(frame)], `frame ${frame} (recorded with ${recorded}, now ${now})`).toBe(
        golden.frames[String(frame)],
      );
    }
  });
});
