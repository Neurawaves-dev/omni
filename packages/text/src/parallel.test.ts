/**
 * Parallel renders of an in-memory composition with text (R3.4, T2b):
 * importing @omni/text adds it to the render worker modules, so 2 workers
 * draw byte-identical frames to 1 worker.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composition, keyframes, rect } from '@omni/core';
import { render, workerModules } from '@omni/render';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { text, textReady } from './index.ts';

const dir = mkdtempSync(join(tmpdir(), 'omni-text-parallel-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeAll(async () => {
  await textReady();
});

const FRAMES = 6;

describe('parallel text renders', () => {
  it('registers @omni/text as a worker module', () => {
    expect(workerModules()).toContain(new URL('./index.ts', import.meta.url).href);
  });

  it('draws the same frames with 2 workers as with 1', async () => {
    const ir = composition({
      id: 'text-parallel',
      width: 240,
      height: 120,
      fps: 30,
      duration: FRAMES / 30,
      children: [
        rect({ id: 'bg', x: 120, y: 60, width: 240, height: 120, fill: '#101828' }),
        text({
          id: 'title',
          text: 'Parallel مرحبا',
          size: 28,
          weight: 700,
          fill: '#ffffff',
          x: 120,
          y: 48,
          rotation: keyframes([
            [0, -4],
            [FRAMES / 30, 4],
          ]),
        }),
        text({
          id: 'units',
          text: 'Words appear one by one',
          size: 16,
          fill: '#7dd3fc',
          x: 120,
          y: 90,
          kinetic: { by: 'word' },
          progress: keyframes([
            [0, 0],
            [FRAMES / 30, 1],
          ]),
        }),
      ],
    });
    const options = { hashes: true } as const;
    const one = await render(ir, { ...options, output: join(dir, 'one/'), workers: 1 });
    const two = await render(ir, { ...options, output: join(dir, 'two/'), workers: 2 });
    expect(two.workers).toBe(2);
    expect(one.hashes).toHaveLength(FRAMES);
    expect(new Set(one.hashes).size).toBe(FRAMES);
    expect(two.hashes).toEqual(one.hashes);
  });
});
