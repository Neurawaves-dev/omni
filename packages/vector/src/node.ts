/**
 * Node-only helpers for @omni/vector: read the files behind a composition's
 * Lottie and LUT assets, so assets whose `src` is a path (not a data: URI)
 * can be rendered. Importing this module registers an asset loader with
 * @omni/render that reads them for every Node renderer (relative paths
 * against the render's `assets.baseDir`), and adds this module to the
 * worker modules, so each render worker reads them too. Call
 * `await loadVectorAssets(ir, { baseDir })` yourself to evaluate without
 * rendering.
 */
import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Composition } from '@omni/core';
import { registerAssetLoader, registerWorkerModule } from '@omni/render';
import { vectorError } from './errors.ts';
import { hasAsset, provideAsset } from './resources.ts';

const KINDS = new Set(['lottie', 'lut']);

async function load(ir: Composition, baseDir: string, skipLoaded: boolean): Promise<number> {
  let count = 0;
  for (const [id, asset] of Object.entries(ir.assets).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!KINDS.has(asset.kind) || asset.src.startsWith('data:')) continue;
    if (skipLoaded && hasAsset(asset.src)) continue;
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

/** Read every file-backed Lottie and LUT asset of `ir` into this process. Returns how many were loaded. */
export async function loadVectorAssets(ir: Composition, options: { baseDir?: string } = {}): Promise<number> {
  return load(ir, options.baseDir ?? process.cwd(), false);
}

// Renderers read what this process does not have yet, so bytes given with provideAsset() are kept.
registerAssetLoader(async (ir, options) => {
  await load(ir, options.baseDir ?? process.cwd(), true);
});
registerWorkerModule(import.meta.url);
