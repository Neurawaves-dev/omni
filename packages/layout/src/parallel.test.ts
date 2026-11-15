/**
 * Parallel renders of an in-memory composition with layout (R3.4, T2b):
 * importing @omni/layout adds it to the render worker modules, so workers
 * have the container types and the layout pass (relations on built-in nodes
 * included) and 2 workers draw byte-identical frames to 1 worker.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composition, keyframes, rect } from '@omni/core';
import { render, workerModules } from '@omni/render';
import { text, textReady } from '@omni/text';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { row } from './index.ts';

const dir = mkdtempSync(join(tmpdir(), 'omni-layout-parallel-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeAll(async () => {
  await textReady();
});

const FRAMES = 6;

describe('parallel layout renders', () => {
  it('registers @omni/layout as a worker module', () => {
    expect(workerModules()).toContain(new URL('./index.ts', import.meta.url).href);
  });

  it('draws the same frames with 2 workers as with 1', async () => {
    const ir = composition({
      id: 'layout-parallel',
      width: 240,
      height: 120,
      fps: 30,
      duration: FRAMES / 30,
      children: [
        row({
          id: 'bars',
          x: 120,
          y: 40,
          gap: 8,
          align: 'end',
          children: [
            rect({ id: 'a', width: 30, height: 20, fill: '#f97316' }),
            rect({
              id: 'b',
              width: keyframes([
                [0, 20],
                [FRAMES / 30, 80],
              ]),
              height: 40,
              fill: '#22c55e',
            }),
            rect({ id: 'c', width: 30, height: 30, fill: '#3b82f6' }),
          ],
        }),
        // Relations on built-in and text nodes: drawn right only when workers have the layout pass.
        text({
          id: 'caption',
          text: 'Below the bars',
          size: 14,
          fill: '#ffffff',
          layout: { below: { to: 'bars', margin: 10 }, alignX: 'bars' },
        }),
        rect({
          id: 'rule',
          height: 2,
          fill: '#ffffff',
          layout: { below: { to: 'caption', margin: 4 }, alignX: { to: 'bars', edge: 'stretch' } },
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
