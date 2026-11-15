import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SQUARE } from '../test/fixtures.ts';
import { pixel, renderFrame, scene } from '../test/helpers.ts';
import { lottie, lutGrade } from './api.ts';
import { lottieAsset } from './lottie.ts';
import { writeCube } from './lut.ts';
import { loadVectorAssets } from './node.ts';

const dir = mkdtempSync(join(tmpdir(), 'omni-vector-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('loadVectorAssets', () => {
  it('reads file-backed Lottie and LUT assets so they render like data: assets', async () => {
    const json = JSON.stringify({ ...SQUARE, nm: 'from-file' });
    writeFileSync(join(dir, 'clip.json'), json);
    writeFileSync(
      join(dir, 'swap.cube'),
      writeCube('swap', 5, (r, g, b) => [b, g, r]),
    );
    const children = [
      lutGrade({ lut: 'grade', children: [lottie({ id: 'clip', asset: 'clip', x: 80, y: 45, frame: 20 })] }),
    ];
    const fromFiles = scene(children, {
      clip: { kind: 'lottie', src: 'clip.json' },
      grade: { kind: 'lut', src: join(dir, 'swap.cube') },
    });
    expect(await loadVectorAssets(fromFiles, { baseDir: dir })).toBe(2);
    const inline = scene(children, {
      clip: lottieAsset(json),
      grade: { kind: 'lut', src: join(dir, 'swap.cube') },
    });
    const a = await renderFrame(fromFiles);
    const b = await renderFrame(inline);
    expect(a.hash).toBe(b.hash);
    // The orange square, graded red <-> blue, is blue-ish.
    expect(pixel(a, 80, 45)[2]).toBeGreaterThan(200);
  });

  it('refuses URLs and reports files that cannot be read', async () => {
    const url = scene([], { clip: { kind: 'lottie', src: 'https://example.com/clip.json' } });
    await expect(loadVectorAssets(url)).rejects.toMatchObject({ code: 'OMNI_VECTOR_ASSET_MISSING' });
    const missing = scene([], { clip: { kind: 'lottie', src: 'nope.json' } });
    await expect(loadVectorAssets(missing, { baseDir: dir })).rejects.toMatchObject({
      code: 'OMNI_VECTOR_ASSET_MISSING',
    });
  });
});
