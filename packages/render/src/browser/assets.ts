/**
 * Loading image assets in a browser. Relative sources resolve against
 * `baseUrl` and are fetched; data: URIs decode in place. File paths and
 * file: URLs cannot be read from a page, so they are refused with a hint.
 * A declared sha256 is checked with SubtleCrypto, as Node checks it.
 */
import type { AssetRef, Composition } from '@omni/core';
import { sha256Hex } from '../digest.ts';
import type { ImageStore } from '../draw/resources.ts';
import { renderError } from '../errors.ts';

export type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;

export type BrowserAssetOptions = {
  /** URL that relative asset sources resolve against. Default: the page's base URL. */
  baseUrl?: string | URL;
  /** Custom loader, for assets that are not URLs. Returns the encoded bytes. */
  load?: (asset: AssetRef, id: string) => Promise<Uint8Array>;
  /** Default: globalThis.fetch. */
  fetch?: FetchLike;
};

function decodeDataUri(src: string, id: string): Uint8Array {
  const comma = src.indexOf(',');
  if (comma < 0)
    throw renderError('OMNI_RENDER_ASSET_LOAD', `Asset "${id}" has a malformed data: URI.`, { path: `assets.${id}` });
  const meta = src.slice(5, comma);
  const body = src.slice(comma + 1);
  if (meta.endsWith(';base64')) {
    const bin = atob(body);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new TextEncoder().encode(decodeURIComponent(body));
}

/** The URL an asset source is fetched from, or null for a data: URI. */
export function assetUrl(src: string, baseUrl: string | URL | undefined, id: string): string | null {
  if (src.startsWith('data:')) return null;
  if (src.startsWith('file:') || /^[a-z]:[\\/]/i.test(src)) {
    throw renderError('OMNI_RENDER_ASSET_LOAD', `Asset "${id}" is a file path (${src}), which a page cannot read.`, {
      path: `assets.${id}`,
      hint: 'Serve the asset over HTTP and give it a path relative to assets.baseUrl, or pass assets.load.',
    });
  }
  const base = baseUrl ?? (typeof document === 'undefined' ? undefined : document.baseURI);
  try {
    return new URL(src, base).href;
  } catch (cause) {
    throw renderError('OMNI_RENDER_ASSET_LOAD', `Asset "${id}" (${src}) does not resolve to a URL.`, {
      path: `assets.${id}`,
      hint: 'Pass assets.baseUrl so relative sources resolve.',
      cause,
    });
  }
}

/** The encoded bytes of an asset, checked against its sha256 when it has one. */
export async function fetchAsset(asset: AssetRef, id: string, options: BrowserAssetOptions = {}): Promise<Uint8Array> {
  let bytes: Uint8Array;
  if (options.load !== undefined) {
    bytes = await options.load(asset, id);
  } else {
    const url = assetUrl(asset.src, options.baseUrl, id);
    if (url === null) {
      bytes = decodeDataUri(asset.src, id);
    } else {
      const fetchFn: FetchLike = options.fetch ?? ((u) => globalThis.fetch(u));
      let response: Awaited<ReturnType<FetchLike>>;
      try {
        response = await fetchFn(url);
      } catch (cause) {
        throw renderError('OMNI_RENDER_ASSET_LOAD', `Could not fetch asset "${id}" from ${url}.`, {
          path: `assets.${id}`,
          cause,
        });
      }
      if (!response.ok) {
        throw renderError(
          'OMNI_RENDER_ASSET_LOAD',
          `Fetching asset "${id}" from ${url} gave HTTP ${response.status}.`,
          {
            path: `assets.${id}`,
          },
        );
      }
      bytes = new Uint8Array(await response.arrayBuffer());
    }
  }
  if (asset.sha256 !== undefined) {
    const actual = await sha256Hex(bytes);
    if (actual !== asset.sha256.toLowerCase()) {
      throw renderError('OMNI_RENDER_ASSET_HASH', `Asset "${id}" has sha256 ${actual}, not ${asset.sha256}.`, {
        path: `assets.${id}.sha256`,
      });
    }
  }
  return bytes;
}

/** Fetch and decode every image asset of a composition into `images`. */
export async function fetchImageAssets(
  ir: Composition,
  images: ImageStore,
  options: BrowserAssetOptions = {},
): Promise<number> {
  let count = 0;
  for (const [id, asset] of Object.entries(ir.assets).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (asset.kind !== 'image') continue;
    const bytes = await fetchAsset(asset, id, options);
    images.add(id, asset.src, bytes, {
      ...(asset.width === undefined ? {} : { width: asset.width }),
      ...(asset.height === undefined ? {} : { height: asset.height }),
    });
    count++;
  }
  return count;
}
