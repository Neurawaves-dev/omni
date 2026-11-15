/**
 * Node-only helpers for @omni/vector: read the files behind a composition's
 * Lottie and LUT assets, so assets whose `src` is a path (not a data: URI)
 * can be rendered. Call `await loadVectorAssets(ir, { baseDir })` once before
 * rendering or evaluating such a composition.
 */
import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Composition } from '@omni/core';
import { vectorError } from './errors.ts';
import { provideAsset } from './resources.ts';

const KINDS = new Set(['lottie', 'lut']);

/** Read every file-backed Lottie and LUT asset of `ir` into this process. Returns how many were loaded. */
export async function loadVectorAssets(ir: Composition, options: { baseDir?: string } = {}): Promise<number> {
  const baseDir = options.baseDir ?? process.cwd();
  let count = 0;
  for (const [id, asset] of Object.entries(ir.assets).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!KINDS.has(asset.kind) || asset.src.startsWith('data:')) continue;
    if (/^https?:\/\//i.test(asset.src)) {
      throw vectorError(
        'OMNI_VECTOR_ASSET_MISSING',
        `Asset "${id}" is a URL (${asset.src}); only local files are read.`,
        {
          path: `assets.${id}`,
        },
      );
    }
    const path = asset.src.startsWith('file:')
      ? fileURLToPath(asset.src)
      : isAbsolute(asset.src)
        ? asset.src
        : resolve(baseDir, asset.src);
    try {
      provideAsset(asset.src, new Uint8Array(await readFile(path)));
    } catch (cause) {
      throw vectorError('OMNI_VECTOR_ASSET_MISSING', `Could not read asset "${id}" from ${path}.`, {
        path: `assets.${id}`,
        cause,
      });
    }
    count++;
  }
  return count;
}
