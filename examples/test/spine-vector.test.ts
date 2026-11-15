/**
 * Golden test for the reference scene examples/spine/vector.ts: the committed
 * assets are exactly what spine/make-vector.ts makes, the morph endpoints draw
 * the source paths, the golden frames hash to the committed values, and a
 * second render (fresh renderer, frames in reverse order) gives the same
 * bytes (P1).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type DrawOp, prepare } from '@omni/core';
import { importSvg, lottieInfo, parseCube } from '@omni/vector';
import { describe, expect, it } from 'vitest';
import { makeVectorAssets, VECTOR_ASSET_PATHS } from '../spine/make-vector.ts';
import vector from '../spine/vector.ts';
import { HEX_LOGO, STAR_LOGO } from '../spine/vector-scene.ts';
import { environment, hashFrames, readGolden, VECTOR_FRAMES } from './golden.ts';

const SPINE = fileURLToPath(new URL('../spine/', import.meta.url));

describe('reference scene spine/vector', () => {
  it('is 10 s at 720p30 and carries its Lottie clip and LUT as data: assets', () => {
    expect(vector).toMatchObject({ width: 1280, height: 720, fps: { num: 30, den: 1 }, durationFrames: 300 });
    expect(vector.assets.clip).toMatchObject({ kind: 'lottie', width: 200, height: 200 });
    expect(vector.assets.grade?.kind).toBe('lut');
    expect(vector.assets.grade?.src.startsWith('data:')).toBe(true);
  });

  it('commits exactly the assets the generator script makes, and they import cleanly', () => {
    const made = makeVectorAssets();
    for (const key of ['svg', 'lottie', 'cube'] as const) {
      expect(readFileSync(VECTOR_ASSET_PATHS[key], 'utf8'), key).toBe(made[key]);
    }
    expect(importSvg(made.svg).warnings).toEqual([]);
    expect(lottieInfo(made.lottie)).toEqual({ width: 200, height: 200, fps: 30, frames: 60, duration: 2 });
    expect(parseCube(made.cube).size).toBe(17);
  });

  it('draws the source paths exactly at the morph endpoints', () => {
    const plan = prepare(vector);
    const logo = (frame: number) =>
      (plan.evaluate(frame / 30).ops.find((op: DrawOp) => op.id === 'morph-logo') as { d: string }).d;
    expect(logo(0)).toBe(HEX_LOGO);
    expect(logo(60)).toBe(STAR_LOGO);
    expect(logo(30)).not.toBe(HEX_LOGO);
    expect(logo(30)).not.toBe(STAR_LOGO);
  });

  it('matches the golden frame hashes, and renders them identically twice', async () => {
    const golden = readGolden('spine-vector');
    const first = await hashFrames(vector, VECTOR_FRAMES, SPINE);
    const second = await hashFrames(vector, [...VECTOR_FRAMES].reverse(), SPINE);
    expect(second).toEqual(first);
    const recorded = JSON.stringify(golden.recordedWith);
    const now = JSON.stringify(environment());
    for (const frame of VECTOR_FRAMES) {
      expect(first[String(frame)], `frame ${frame} (recorded with ${recorded}, now ${now})`).toBe(
        golden.frames[String(frame)],
      );
    }
  });
});
