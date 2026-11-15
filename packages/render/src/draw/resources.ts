/**
 * CanvasKit resources shared across frames: parsed SVG paths and decoded
 * images. CanvasKit objects live in WASM memory and are freed by hand, so
 * both stores delete what they evict and everything on dispose().
 */
import type { CanvasKit, Image, Path } from 'canvaskit-wasm';
import { renderError } from '../errors.ts';

/** SVG path strings parsed once into CanvasKit paths, kept in a count-bounded LRU. */
export class PathCache {
  readonly #ck: CanvasKit;
  readonly #max: number;
  readonly #paths = new Map<string, Path>();

  constructor(ck: CanvasKit, max = 1024) {
    this.#ck = ck;
    this.#max = max;
  }

  /** The parsed path for `d`. Throws OMNI_RENDER_BAD_PATH naming the node `id`. */
  get(d: string, id: string): Path {
    const found = this.#paths.get(d);
    if (found !== undefined) {
      this.#paths.delete(d);
      this.#paths.set(d, found);
      return found;
    }
    const path = this.#ck.Path.MakeFromSVGString(d);
    if (path === null) {
      throw renderError('OMNI_RENDER_BAD_PATH', `Node "${id}" has SVG path data that does not parse.`, {
        path: `nodes.${id}.props.d`,
        details: { d: d.length > 200 ? `${d.slice(0, 200)}...` : d },
      });
    }
    this.#paths.set(d, path);
    if (this.#paths.size > this.#max) {
      const oldest = this.#paths.keys().next().value as string;
      this.#paths.get(oldest)?.delete();
      this.#paths.delete(oldest);
    }
    return path;
  }

  get size(): number {
    return this.#paths.size;
  }

  dispose(): void {
    for (const path of this.#paths.values()) path.delete();
    this.#paths.clear();
  }
}

export type LoadedImage = { image: Image; width: number; height: number; bytes: number };

/** True when every pixel of premultiplied (or unpremultiplied) RGBA bytes has alpha 255. */
export function isOpaque(rgba: Uint8Array): boolean {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return false;
  return true;
}

/**
 * A raster copy of `image` that is premultiplied, or typed opaque when every
 * pixel is opaque (opaque images draw as plain copies). The caller owns both.
 */
export function premultipliedCopy(ck: CanvasKit, image: Image): Image {
  const width = image.width();
  const height = image.height();
  const info = {
    width,
    height,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Premul,
    colorSpace: ck.ColorSpace.SRGB,
  };
  const pixels = image.readPixels(0, 0, info) as Uint8Array | null;
  if (pixels === null) throw renderError('OMNI_RENDER_ASSET_LOAD', 'CanvasKit could not read back a decoded image.');
  const copy = ck.MakeImage(
    { ...info, alphaType: isOpaque(pixels) ? ck.AlphaType.Opaque : ck.AlphaType.Premul },
    pixels,
    width * 4,
  );
  if (copy === null) throw renderError('OMNI_RENDER_ASSET_LOAD', 'CanvasKit could not create an image from pixels.');
  return copy;
}

function checkSize(
  assetId: string,
  src: string,
  width: number,
  height: number,
  declared: { width?: number; height?: number } | undefined,
): void {
  if (
    (declared?.width !== undefined && declared.width !== width) ||
    (declared?.height !== undefined && declared.height !== height)
  ) {
    throw renderError(
      'OMNI_RENDER_ASSET_SIZE',
      `Asset "${assetId}" declares ${declared?.width}x${declared?.height} but ${src} is ${width}x${height}.`,
      { path: `assets.${assetId}`, details: { declared, actual: { width, height } } },
    );
  }
}

/** Decoded image assets by asset id. Images carry mipmaps so downscaled draws stay smooth. */
export class ImageStore {
  readonly #ck: CanvasKit;
  readonly #images = new Map<string, LoadedImage & { src: string }>();

  constructor(ck: CanvasKit) {
    this.#ck = ck;
  }

  /**
   * Decode encoded bytes (PNG, JPEG, WebP, GIF) for an asset. When the asset
   * declares a size, the decoded image must match it (OMNI_RENDER_ASSET_SIZE).
   * Images are stored premultiplied, or marked opaque when every pixel is,
   * because CanvasKit's raster backend draws unpremultiplied images through
   * a much slower path (about 20 times slower for plain copies).
   */
  add(assetId: string, src: string, encoded: Uint8Array, declared?: { width?: number; height?: number }): LoadedImage {
    const existing = this.#images.get(assetId);
    if (existing !== undefined && existing.src === src) {
      checkSize(assetId, src, existing.width, existing.height, declared);
      return existing;
    }
    const decoded = this.#ck.MakeImageFromEncoded(encoded);
    if (decoded === null) {
      throw renderError('OMNI_RENDER_ASSET_LOAD', `Asset "${assetId}" (${src}) is not an image CanvasKit can decode.`, {
        path: `assets.${assetId}`,
      });
    }
    const width = decoded.width();
    const height = decoded.height();
    let prepared: Image;
    try {
      checkSize(assetId, src, width, height, declared);
      prepared = premultipliedCopy(this.#ck, decoded);
    } finally {
      decoded.delete();
    }
    const image = prepared.makeCopyWithDefaultMipmaps();
    prepared.delete();
    existing?.image.delete();
    const entry = { image, width, height, bytes: Math.ceil((width * height * 4 * 4) / 3), src };
    this.#images.set(assetId, entry);
    return entry;
  }

  /** Add an already decoded CanvasKit image (tests, generated assets). The store takes ownership. */
  adopt(assetId: string, src: string, image: Image): LoadedImage {
    this.#images.get(assetId)?.image.delete();
    const width = image.width();
    const height = image.height();
    const entry = { image, width, height, bytes: width * height * 4, src };
    this.#images.set(assetId, entry);
    return entry;
  }

  /** Delete one image and forget it (for drawers that keep generated images here and bound their own cache). */
  forget(assetId: string): void {
    const entry = this.#images.get(assetId);
    if (entry === undefined) return;
    entry.image.delete();
    this.#images.delete(assetId);
  }

  get(assetId: string, nodeId: string): LoadedImage {
    const found = this.#images.get(assetId);
    if (found === undefined) {
      throw renderError(
        'OMNI_RENDER_ASSET_MISSING',
        `Image "${nodeId}" uses asset "${assetId}", which is not loaded.`,
        {
          path: `nodes.${nodeId}.props.asset`,
        },
      );
    }
    return found;
  }

  has(assetId: string): boolean {
    return this.#images.has(assetId);
  }

  dispose(): void {
    for (const entry of this.#images.values()) entry.image.delete();
    this.#images.clear();
  }
}
