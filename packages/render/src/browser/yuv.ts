/**
 * RGBA to I420 with BT.709 coefficients in limited range (Y 16-235, Cb and
 * Cr 16-240), the encoding the Node encoder asks ffmpeg for. Chroma is the
 * mean of each 2x2 block (center sited). Alpha is ignored, as ffmpeg's
 * rgba to yuv420p conversion ignores it. Pure and browser-safe.
 */

const KR = 0.2126;
const KB = 0.0722;
const KG = 1 - KR - KB;
const Y_SCALE = 219 / 255;
const CB_SCALE = 224 / 255 / (2 * (1 - KB));
const CR_SCALE = 224 / 255 / (2 * (1 - KR));

const clamp8 = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/**
 * Convert unpremultiplied RGBA (width * height * 4 bytes) to planar I420
 * (Y, then Cb, then Cr; width * height * 3 / 2 bytes). Width and height must
 * be even. Writes into `out` when given.
 */
export function rgbaToI420(rgba: Uint8Array, width: number, height: number, out?: Uint8Array): Uint8Array {
  if (width % 2 !== 0 || height % 2 !== 0) throw new RangeError('I420 needs an even width and height.');
  const size = width * height;
  if (rgba.length !== size * 4) throw new RangeError(`Expected ${size * 4} RGBA bytes, got ${rgba.length}.`);
  const dst = out ?? new Uint8Array((size * 3) / 2);
  if (dst.length !== (size * 3) / 2) throw new RangeError(`Expected an output of ${(size * 3) / 2} bytes.`);
  const cw = width / 2;
  const cbOff = size;
  const crOff = size + size / 4;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const p = (y + dy) * width + x + dx;
          const r = rgba[4 * p] as number;
          const g = rgba[4 * p + 1] as number;
          const b = rgba[4 * p + 2] as number;
          dst[p] = clamp8(16 + Y_SCALE * (KR * r + KG * g + KB * b));
          sr += r;
          sg += g;
          sb += b;
        }
      }
      const r = sr / 4;
      const g = sg / 4;
      const b = sb / 4;
      const luma = KR * r + KG * g + KB * b;
      const c = (y / 2) * cw + x / 2;
      dst[cbOff + c] = clamp8(128 + CB_SCALE * (b - luma));
      dst[crOff + c] = clamp8(128 + CR_SCALE * (r - luma));
    }
  }
  return dst;
}
