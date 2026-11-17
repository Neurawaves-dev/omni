/**
 * A generated theme travels inside the composition (`theme: { id, tokens }`),
 * so parallel render workers, which never saw it registered, draw the same
 * bytes as one worker. The fake provider is the only "model" here.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composition, keyframes, rect } from '@omni/core';
import { fakeLlm } from '@omni/llm';
import { render } from '@omni/render';
import { text, textReady } from '@omni/text';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sampleInput } from '../../test/fixtures.ts';
import { findTheme, themeRef } from '../index.ts';
import { generateTheme } from './index.ts';

const dir = mkdtempSync(join(tmpdir(), 'omni-themegen-parallel-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeAll(async () => {
  await textReady();
});

const FRAMES = 4;

const scene = (theme?: ReturnType<typeof themeRef>) =>
  composition({
    id: 'inline-theme',
    width: 240,
    height: 120,
    fps: 30,
    duration: FRAMES / 30,
    ...(theme === undefined ? {} : { theme }),
    children: [
      rect({
        id: 'card',
        x: 120,
        y: 60,
        width: 200,
        height: 80,
        fill: '#444444',
        stroke: '#888888',
      }),
      text({
        id: 'title',
        text: 'Generated',
        size: 24,
        x: 120,
        y: 52,
        opacity: keyframes([
          [0, 0.4],
          [FRAMES / 30, 1],
        ]),
      }),
    ],
  });

async function hashes(ir: ReturnType<typeof scene>, workers: number, name: string): Promise<string[]> {
  const result = await render(ir, { hashes: true, output: join(dir, `${name}/`), workers });
  expect(result.workers).toBe(workers);
  return result.hashes ?? [];
}

describe('inline generated themes in parallel renders', () => {
  it('draws byte-identical frames with 1 and 2 workers, without registering the theme', async () => {
    const llm = fakeLlm({ script: [JSON.stringify({ ...sampleInput(), id: 'generated-tides' })] });
    const { theme } = await generateTheme({ brief: 'tides' }, { provider: llm, model: 'fake' });
    expect(findTheme('generated-tides')).toBeUndefined();
    const ir = scene(themeRef(theme));
    const one = await hashes(ir, 1, 'one');
    const two = await hashes(ir, 2, 'two');
    expect(one).toHaveLength(FRAMES);
    expect(two).toEqual(one);

    // The theme is really applied: the same scene without a theme, or with another one, draws other bytes.
    const plain = await hashes(scene(), 1, 'plain');
    expect(plain).not.toEqual(one);
    const other = JSON.stringify({
      ...sampleInput(),
      id: 'generated-other',
      colors: { ...sampleInput().colors, ink: '#ffcc00' },
    });
    const second = await generateTheme({ brief: 'other' }, { provider: fakeLlm({ script: [other] }), model: 'fake' });
    expect(await hashes(scene(themeRef(second.theme)), 1, 'other')).not.toEqual(one);
  });
});
