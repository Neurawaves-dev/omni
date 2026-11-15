/**
 * Loading image assets in Node. Sources may be relative paths (resolved
 * against `baseDir`), absolute paths, file: URLs or data: URIs. The renderer
 * never fetches from the network.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AssetRef, Composition } from '@omni/core';
import type { ImageStore } from './draw/resources.ts';
import { renderError } from './errors.ts';

export type AssetOptions = {
  /** Directory that relative asset paths resolve against. Default: the current directory. */
  baseDir?: string;
  /** Custom loader, for assets that are not files. Returns the encoded bytes. */
  load?: (asset: AssetRef, id: string) => Promise<Uint8Array>;
};

function decodeDataUri(src: string, id: string): Uint8Array {
  const comma = src.indexOf(',');
  if (comma < 0)
    throw renderError('OMNI_RENDER_ASSET_LOAD', `Asset "${id}" has a malformed data: URI.`, { path: `assets.${id}` });
  const meta = src.slice(5, comma);
  const body = src.slice(comma + 1);
  return meta.endsWith(';base64')
    ? new Uint8Array(Buffer.from(body, 'base64'))
    : new Uint8Array(Buffer.from(decodeURIComponent(body), 'utf8'));
}

/** Where an asset's bytes live on disk, or null for a data: URI. */
export function assetPath(src: string, baseDir: string, id: string): string | null {
  if (src.startsWith('data:')) return null;
  if (/^https?:\/\//i.test(src)) {
    throw renderError(
      'OMNI_RENDER_ASSET_LOAD',
      `Asset "${id}" is a URL (${src}); the renderer reads local files only.`,
      {
        path: `assets.${id}`,
        hint: 'Download the file first and point the asset at the local copy.',
      },
    );
  }
  if (src.startsWith('file:')) return fileURLToPath(src);
  return isAbsolute(src) ? src : resolve(baseDir, src);
}

/** The encoded bytes of an asset, checked against its sha256 when it has one. */
export async function readAsset(asset: AssetRef, id: string, options: AssetOptions = {}): Promise<Uint8Array> {
  let bytes: Uint8Array;
  if (options.load !== undefined) {
    bytes = await options.load(asset, id);
  } else {
    const path = assetPath(asset.src, options.baseDir ?? process.cwd(), id);
    try {
      bytes = path === null ? decodeDataUri(asset.src, id) : new Uint8Array(await readFile(path));
    } catch (cause) {
      if ((cause as { code?: string }).code?.startsWith('OMNI_') === true) throw cause;
      throw renderError('OMNI_RENDER_ASSET_LOAD', `Could not read asset "${id}" from ${path ?? 'its data: URI'}.`, {
        path: `assets.${id}`,
        cause,
      });
    }
  }
  if (asset.sha256 !== undefined) {
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== asset.sha256.toLowerCase()) {
      throw renderError('OMNI_RENDER_ASSET_HASH', `Asset "${id}" has sha256 ${actual}, not ${asset.sha256}.`, {
        path: `assets.${id}.sha256`,
      });
    }
  }
  return bytes;
}

/** Decode every image asset of a composition into `images`. */
export async function loadImageAssets(
  ir: Composition,
  images: ImageStore,
  options: AssetOptions = {},
): Promise<number> {
  let count = 0;
  for (const [id, asset] of Object.entries(ir.assets).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (asset.kind !== 'image') continue;
    const bytes = await readAsset(asset, id, options);
    images.add(id, asset.src, bytes, {
      ...(asset.width === undefined ? {} : { width: asset.width }),
      ...(asset.height === undefined ? {} : { height: asset.height }),
    });
    count++;
  }
  return count;
}

/**
 * Loads a composition's assets of another kind into this thread (a package's own store), before a renderer is
 * made. Runs outside frame code, so it may read files.
 */
export type AssetLoader = (ir: Composition, options: AssetOptions) => Promise<void>;

const assetLoaders: AssetLoader[] = [];

/**
 * Have every Node renderer run `loader` before it is made, in this thread and in each render worker (a package
 * registers it from a worker module, so workers register it too). The same loader again is ignored.
 */
export function registerAssetLoader(loader: AssetLoader): void {
  if (!assetLoaders.includes(loader)) assetLoaders.push(loader);
}

/** Run the registered asset loaders for `ir`, in registration order. */
export async function runAssetLoaders(ir: Composition, options: AssetOptions = {}): Promise<void> {
  for (const loader of assetLoaders) await loader(ir, options);
}
