/**
 * Pixel conversions. CanvasKit raster surfaces hold premultiplied RGBA; frames
 * leave the renderer unpremultiplied, which is what ffmpeg's `rgba` and PNG
 * expect. Opaque pixels are the same in both forms.
 */

/** The Uint32 fast path reads RGBA bytes as 0xAABBGGRR, which needs a little-endian host. */
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/**
 * Unpremultiply RGBA bytes from `src` into `dst` (they may be the same
 * array). Each color channel becomes round(c * 255 / a), capped at 255, and
 * fully transparent pixels become 0, 0, 0, 0. Returns true when every pixel
 * was opaque.
 */
export function unpremultiply(src: Uint8Array, dst: Uint8Array): boolean {
  if (dst !== src) dst.set(src);
  if (!LITTLE_ENDIAN || dst.byteOffset % 4 !== 0) return unpremultiplyBytes(dst);
  const words = new Uint32Array(dst.buffer, dst.byteOffset, dst.length >> 2);
  let opaque = true;
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as number;
    const a = w >>> 24;
    if (a === 255) continue;
    opaque = false;
    if (a === 0) {
      words[i] = 0;
      continue;
    }
    const s = 255 / a;
    const r = Math.min(255, Math.round((w & 0xff) * s));
    const g = Math.min(255, Math.round(((w >>> 8) & 0xff) * s));
    const b = Math.min(255, Math.round(((w >>> 16) & 0xff) * s));
    words[i] = ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
  }
  return opaque;
}

function unpremultiplyBytes(px: Uint8Array): boolean {
  let opaque = true;
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3] as number;
    if (a === 255) continue;
    opaque = false;
    if (a === 0) {
      px[i] = 0;
      px[i + 1] = 0;
      px[i + 2] = 0;
      continue;
    }
    const s = 255 / a;
    px[i] = Math.min(255, Math.round((px[i] as number) * s));
    px[i + 1] = Math.min(255, Math.round((px[i + 1] as number) * s));
    px[i + 2] = Math.min(255, Math.round((px[i + 2] as number) * s));
  }
  return opaque;
}
