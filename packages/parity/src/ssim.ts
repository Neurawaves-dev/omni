/**
 * A small SSIM (structural similarity, Wang et al. 2004) for grayscale
 * images: an 11x11 Gaussian window with sigma 1.5, C1 = (0.01 L)^2 and
 * C2 = (0.03 L)^2 with L = 255, averaged over the pixels where the whole
 * window fits. Written for T3's Arabic parity check against headless
 * Chromium; T5's browser parity harness compares whole frames with it.
 */

export type Gray = { data: Float64Array; width: number; height: number };

/** Luminance (Rec. 709) of unpremultiplied RGBA, composited over white. */
export function toGray(rgba: Uint8Array, width: number, height: number): Gray {
  const data = new Float64Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const a = (rgba[4 * i + 3] as number) / 255;
    const over = (c: number) => c * a + 255 * (1 - a);
    data[i] =
      0.2126 * over(rgba[4 * i] as number) +
      0.7152 * over(rgba[4 * i + 1] as number) +
      0.0722 * over(rgba[4 * i + 2] as number);
  }
  return { data, width, height };
}

/** A copy of a rectangle of an image; pixels outside the image read as white. */
export function crop(img: Gray, x: number, y: number, width: number, height: number): Gray {
  const data = new Float64Array(width * height).fill(255);
  for (let j = 0; j < height; j++) {
    const sy = y + j;
    if (sy < 0 || sy >= img.height) continue;
    for (let i = 0; i < width; i++) {
      const sx = x + i;
      if (sx < 0 || sx >= img.width) continue;
      data[j * width + i] = img.data[sy * img.width + sx] as number;
    }
  }
  return { data, width, height };
}

/** The bounding box of pixels darker than `threshold` inside rows [top, bottom), or null. */
export function inkBounds(
  img: Gray,
  top = 0,
  bottom = img.height,
  threshold = 250,
): { l: number; t: number; r: number; b: number } | null {
  let l = img.width;
  let t = bottom;
  let r = -1;
  let b = -1;
  for (let y = top; y < bottom; y++) {
    for (let x = 0; x < img.width; x++) {
      if ((img.data[y * img.width + x] as number) >= threshold) continue;
      if (x < l) l = x;
      if (x > r) r = x;
      if (y < t) t = y;
      if (y > b) b = y;
    }
  }
  return r < 0 ? null : { l, t, r: r + 1, b: b + 1 };
}

function kernel(radius: number, sigma: number): Float64Array {
  const k = new Float64Array(2 * radius + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    k[i + radius] = v;
    sum += v;
  }
  for (let i = 0; i < k.length; i++) k[i] = (k[i] as number) / sum;
  return k;
}

/** Separable Gaussian filter, keeping only the region where the whole window fits. */
function filter(src: Float64Array, width: number, height: number, k: Float64Array): Float64Array {
  const r = (k.length - 1) / 2;
  const w2 = width - 2 * r;
  const h2 = height - 2 * r;
  const tmp = new Float64Array(w2 * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < w2; x++) {
      let s = 0;
      for (let i = 0; i < k.length; i++) s += (k[i] as number) * (src[y * width + x + i] as number);
      tmp[y * w2 + x] = s;
    }
  }
  const out = new Float64Array(w2 * h2);
  for (let y = 0; y < h2; y++) {
    for (let x = 0; x < w2; x++) {
      let s = 0;
      for (let i = 0; i < k.length; i++) s += (k[i] as number) * (tmp[(y + i) * w2 + x] as number);
      out[y * w2 + x] = s;
    }
  }
  return out;
}

/** Mean SSIM of two grayscale images of the same size (at least 11 x 11). */
export function ssim(a: Gray, b: Gray): number {
  if (a.width !== b.width || a.height !== b.height) throw new Error('SSIM needs images of the same size.');
  const { width, height } = a;
  const k = kernel(5, 1.5);
  if (width < k.length || height < k.length) throw new Error('SSIM needs images of at least 11 x 11 pixels.');
  const n = width * height;
  const aa = new Float64Array(n);
  const bb = new Float64Array(n);
  const ab = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = a.data[i] as number;
    const y = b.data[i] as number;
    aa[i] = x * x;
    bb[i] = y * y;
    ab[i] = x * y;
  }
  const muA = filter(a.data, width, height, k);
  const muB = filter(b.data, width, height, k);
  const sAA = filter(aa, width, height, k);
  const sBB = filter(bb, width, height, k);
  const sAB = filter(ab, width, height, k);
  const C1 = (0.01 * 255) ** 2;
  const C2 = (0.03 * 255) ** 2;
  let sum = 0;
  for (let i = 0; i < muA.length; i++) {
    const ma = muA[i] as number;
    const mb = muB[i] as number;
    const va = (sAA[i] as number) - ma * ma;
    const vb = (sBB[i] as number) - mb * mb;
    const cov = (sAB[i] as number) - ma * mb;
    sum += ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
  }
  return sum / muA.length;
}

export type Alignment = { ssim: number; dx: number; dy: number };

/**
 * The best SSIM of `b` against `a` over whole-pixel shifts of up to `range`
 * in each direction, comparing the region both cover.
 */
export function bestAlignedSsim(a: Gray, b: Gray, range = 4): Alignment {
  let best: Alignment = { ssim: Number.NEGATIVE_INFINITY, dx: 0, dy: 0 };
  const w = a.width - 2 * range;
  const h = a.height - 2 * range;
  const base = crop(a, range, range, w, h);
  for (let dy = -range; dy <= range; dy++) {
    for (let dx = -range; dx <= range; dx++) {
      const s = ssim(base, crop(b, range + dx, range + dy, w, h));
      if (s > best.ssim) best = { ssim: s, dx, dy };
    }
  }
  return best;
}

export type FrameComparison = {
  /** Mean SSIM of the luminance (Rec. 709, over white), 1 for identical frames. */
  ssim: number;
  /** The two frames are byte-identical. */
  identical: boolean;
  /** Pixels where any channel differs. */
  differingPixels: number;
  /** Largest difference in any channel, 0 to 255. */
  maxDiff: number;
  /** Mean absolute difference over all channels, 0 to 255. */
  meanAbsDiff: number;
};

/** Compare two RGBA frames of the same size: SSIM plus byte-level statistics. */
export function compareRgba(a: Uint8Array, b: Uint8Array, width: number, height: number): FrameComparison {
  if (a.length !== width * height * 4 || b.length !== a.length)
    throw new Error('Frames must both be width*height*4 bytes.');
  let differingPixels = 0;
  let maxDiff = 0;
  let sum = 0;
  for (let p = 0; p < a.length; p += 4) {
    let differs = false;
    for (let c = 0; c < 4; c++) {
      const d = Math.abs((a[p + c] as number) - (b[p + c] as number));
      if (d > 0) differs = true;
      if (d > maxDiff) maxDiff = d;
      sum += d;
    }
    if (differs) differingPixels++;
  }
  const identical = differingPixels === 0;
  return {
    ssim: identical ? 1 : ssim(toGray(a, width, height), toGray(b, width, height)),
    identical,
    differingPixels,
    maxDiff,
    meanAbsDiff: sum / a.length,
  };
}
