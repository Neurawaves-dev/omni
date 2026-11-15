/**
 * Parallel renders of in-memory vector compositions (R3.4, T2b): importing
 * @omni/vector (and @omni/vector/node for file-backed assets) adds them to
 * the render worker modules, so 2 workers draw the frames 1 worker draws:
 * scope drawers, the path morph, Lottie parsed in each worker's prepare from
 * a data: asset and from a file read by the registered asset loader.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composition, keyframes, path } from '@omni/core';
import { render, workerModules } from '@omni/render';
import { afterAll, describe, expect, it } from 'vitest';
import { SQUARE } from '../test/fixtures.ts';
import { art, H, W } from '../test/helpers.ts';
import { glow, lottie, mask, transition } from './api.ts';
import { lottieAsset } from './lottie.ts';
import './node.ts';

const dir = mkdtempSync(join(tmpdir(), 'omni-vector-parallel-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
writeFileSync(join(dir, 'square.json'), JSON.stringify(SQUARE));

const FRAMES = 6;
const play = keyframes([
  [0, 0],
  [0.5, 60],
]);
const ir = composition({
  id: 'vector-parallel',
  width: W,
  height: H,
  fps: 10,
  duration: FRAMES / 10,
  assets: {
    inline: lottieAsset({ ...SQUARE, nm: 'inline-parallel' }),
    file: { kind: 'lottie', src: 'square.json', width: 100, height: 100, duration: 2 },
  },
  children: [
    transition(art('a'), art('b'), {
      kind: 'wipe',
      progress: keyframes([
        [0, 0],
        [0.5, 1],
      ]),
    }),
    path({
      id: 'morph',
      x: 40,
      y: 45,
      d: keyframes([
        [0, 'M-20 -20 L20 -20 L20 20 L-20 20 Z'],
        [0.5, 'M0 -24 L24 0 L0 24 L-24 0 Z'],
      ]),
      fill: '#40e0d0',
    }),
    glow({
      radius: 4,
      children: [lottie({ id: 'inline', asset: 'inline', x: 110, y: 30, width: 50, height: 50, frame: play })],
    }),
    mask(
      lottie({ id: 'file', asset: 'file', x: 110, y: 65, width: 50, height: 50, frame: play }),
      art('matte', [W, H]),
    ),
  ],
});

describe('parallel vector renders', () => {
  it('registers @omni/vector and @omni/vector/node as worker modules', () => {
    const urls = workerModules();
    expect(urls).toContain(new URL('./index.ts', import.meta.url).href);
    expect(urls).toContain(new URL('./node.ts', import.meta.url).href);
  });

  it('draws the same frames with 2 workers as with 1', async () => {
    const options = { assets: { baseDir: dir }, hashes: true, frames: [0, FRAMES - 1] as const };
    const one = await render(ir, { ...options, output: join(dir, 'one/'), workers: 1 });
    const two = await render(ir, { ...options, output: join(dir, 'two/'), workers: 2 });
    expect(two.workers).toBe(2);
    expect(one.hashes).toHaveLength(FRAMES);
    expect(new Set(one.hashes).size).toBe(FRAMES);
    expect(two.hashes).toEqual(one.hashes);
  });
});
