/**
 * Bytes of the assets vector nodes use (Lottie JSON, .cube LUTs). An asset
 * whose `src` is a `data:` URI carries its own bytes; any other `src` needs
 * its bytes provided to this process first (`provideAsset`, or
 * `loadVectorAssets` from @omni/vector/node). Nodes put a short content key
 * in their draw ops, never the bytes, so op hashes stay small.
 */
import { type AssetRef, blake3Hex } from '@omni/core';
import { vectorError } from './errors.ts';

const bytesByKey = new Map<string, Uint8Array>();
const keyBySrc = new Map<string, string>();

function encodeBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

function decodeBase64(base64: string): Uint8Array {
  const text = atob(base64);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

function decodeDataUri(src: string): Uint8Array {
  const comma = src.indexOf(',');
  if (comma < 0) throw vectorError('OMNI_VECTOR_ASSET_MISSING', 'An asset has a malformed data: URI.');
  const meta = src.slice(5, comma);
  const body = src.slice(comma + 1);
  return meta.endsWith(';base64') ? decodeBase64(body) : new TextEncoder().encode(decodeURIComponent(body));
}

/** An asset that carries its bytes in a `data:` URI, so the composition stays self-contained. */
export function dataAsset(
  kind: string,
  content: Uint8Array | string,
  mime = 'application/octet-stream',
  extra: Partial<Omit<AssetRef, 'kind' | 'src'>> = {},
): AssetRef {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  return { kind, src: `data:${mime};base64,${encodeBase64(bytes)}`, ...extra };
}

/** Give this process the bytes of an asset whose `src` is a file path or another non-data source. Returns the content key. */
export function provideAsset(src: string, bytes: Uint8Array): string {
  const key = blake3Hex(src).slice(0, 32);
  keyBySrc.set(src, key);
  bytesByKey.set(key, bytes);
  return key;
}

/** The content key of an asset's `src`, registering its bytes on first sight. Throws OMNI_VECTOR_ASSET_MISSING. */
export function assetKey(src: string, owner: string): string {
  const known = keyBySrc.get(src);
  if (known !== undefined) return known;
  if (src.startsWith('data:')) {
    const key = blake3Hex(src).slice(0, 32);
    bytesByKey.set(key, decodeDataUri(src));
    keyBySrc.set(src, key);
    return key;
  }
  throw vectorError(
    'OMNI_VECTOR_ASSET_MISSING',
    `Node "${owner}" uses the asset "${src}", whose bytes are not loaded.`,
    {
      path: `nodes.${owner}`,
    },
  );
}

/** The bytes registered under a content key. Throws OMNI_VECTOR_ASSET_MISSING. */
export function assetBytes(key: string, owner = ''): Uint8Array {
  const bytes = bytesByKey.get(key);
  if (bytes === undefined) {
    throw vectorError(
      'OMNI_VECTOR_ASSET_MISSING',
      `The bytes for asset key ${key} are not in this process${owner === '' ? '' : ` (node "${owner}")`}.`,
    );
  }
  return bytes;
}

/** Whether this process has the bytes for an asset `src` (provided, or decoded from its data: URI). */
export function hasAsset(src: string): boolean {
  return keyBySrc.has(src);
}

export function assetText(key: string, owner = ''): string {
  return new TextDecoder().decode(assetBytes(key, owner));
}
