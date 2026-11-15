/**
 * Conversions from FrameState values to CanvasKit values. Browser-safe: this
 * folder never imports Node modules, so the same drawing code runs in T5's
 * browser backends.
 */
import type { BlendMode, Mat2D } from '@omni/core';
import type { CanvasKit, BlendMode as CkBlendMode } from 'canvaskit-wasm';

/** A Mat2D [a, b, c, d, e, f] as CanvasKit's row-major 3x2 [a, c, e, b, d, f]. */
export function ckMatrix(m: Readonly<Mat2D>): number[] {
  return [m[0], m[2], m[4], m[1], m[3], m[5]];
}

/** m · n: apply n first, then m. */
export function mul(m: Readonly<Mat2D>, n: Readonly<Mat2D>): Mat2D {
  const [a, b, c, d, e, f] = m;
  const [a2, b2, c2, d2, e2, f2] = n;
  return [a * a2 + c * b2, b * a2 + d * b2, a * c2 + c * d2, b * c2 + d * d2, a * e2 + c * f2 + e, b * e2 + d * f2 + f];
}

export function isIdentity(m: Readonly<Mat2D>): boolean {
  return m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;
}

/** A translation by whole pixels only (images drawn this way are plain copies). */
export function isIntegerTranslate(m: Readonly<Mat2D>): boolean {
  return m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && Number.isInteger(m[4]) && Number.isInteger(m[5]);
}

const BLEND_NAMES: Record<BlendMode, string> = {
  normal: 'SrcOver',
  multiply: 'Multiply',
  screen: 'Screen',
  overlay: 'Overlay',
  darken: 'Darken',
  lighten: 'Lighten',
  'color-dodge': 'ColorDodge',
  'color-burn': 'ColorBurn',
  'hard-light': 'HardLight',
  'soft-light': 'SoftLight',
  difference: 'Difference',
  exclusion: 'Exclusion',
  hue: 'Hue',
  saturation: 'Saturation',
  color: 'Color',
  luminosity: 'Luminosity',
  plus: 'Plus',
};

const blendTables = new WeakMap<CanvasKit, Map<BlendMode, CkBlendMode>>();

/** The CanvasKit blend mode for a FrameState blend mode. */
export function ckBlend(ck: CanvasKit, mode: BlendMode): CkBlendMode {
  let table = blendTables.get(ck);
  if (table === undefined) {
    table = new Map();
    const modes = ck.BlendMode as unknown as Record<string, CkBlendMode>;
    for (const [name, ckName] of Object.entries(BLEND_NAMES))
      table.set(name as BlendMode, modes[ckName] as CkBlendMode);
    blendTables.set(ck, table);
  }
  const found = table.get(mode);
  if (found === undefined) throw new Error(`Unknown blend mode "${mode}".`);
  return found;
}

/** Every blend mode the drawers support. */
export const SUPPORTED_BLENDS: readonly BlendMode[] = Object.keys(BLEND_NAMES) as BlendMode[];
