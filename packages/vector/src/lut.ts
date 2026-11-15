/**
 * Adobe/Resolve `.cube` 3D LUTs: a parser, a generator for tests and the
 * example scene, and the strip image the grading shader samples (the size
 * blue slices side by side, each slice size x size with red along x and green
 * along y).
 */
import type { AssetRef } from '@omni/core';
import type { DrawEnv } from '@omni/render';
import type { Image } from 'canvaskit-wasm';
import { vectorError } from './errors.ts';
import { dataAsset } from './resources.ts';

export type Lut3D = {
  title: string;
  size: number;
  /** size^3 RGB triples, red changing fastest, as in the file; values already scaled to 0..1 by the domain. */
  data: Float32Array;
};

/** Parse a `.cube` file. Throws OMNI_VECTOR_BAD_LUT. */
export function parseCube(text: string): Lut3D {
  let title = '';
  let size = 0;
  let min = [0, 0, 0];
  let max = [1, 1, 1];
  const values: number[] = [];
  const lines = text.split(/\r?\n/);
  for (let n = 0; n < lines.length; n++) {
    const line = (lines[n] as string).replace(/#.*$/, '').trim();
    if (line === '') continue;
    const [word = '', ...rest] = line.split(/\s+/);
    const at = `line ${n + 1}`;
    if (word === 'TITLE') {
      title = line.slice(5).trim().replace(/^"|"$/g, '');
    } else if (word === 'LUT_3D_SIZE') {
      size = Number(rest[0]);
      if (!Number.isInteger(size) || size < 2 || size > 65) {
        throw vectorError('OMNI_VECTOR_BAD_LUT', `LUT_3D_SIZE must be an integer from 2 to 65 (${at}).`);
      }
    } else if (word === 'LUT_1D_SIZE') {
      throw vectorError('OMNI_VECTOR_BAD_LUT', `1D LUTs are not supported (${at}).`);
    } else if (word === 'DOMAIN_MIN' || word === 'DOMAIN_MAX') {
      const triple = rest.map(Number);
      if (triple.length !== 3 || !triple.every(Number.isFinite)) {
        throw vectorError('OMNI_VECTOR_BAD_LUT', `${word} needs three numbers (${at}).`);
      }
      if (word === 'DOMAIN_MIN') min = triple;
      else max = triple;
    } else if (/^[+-]?[\d.]/.test(word)) {
      const triple = [word, ...rest].map(Number);
      if (triple.length !== 3 || !triple.every(Number.isFinite)) {
        throw vectorError('OMNI_VECTOR_BAD_LUT', `Expected three numbers (${at}).`);
      }
      for (let k = 0; k < 3; k++) {
        const lo = min[k] as number;
        const hi = max[k] as number;
        values.push(hi === lo ? 0 : ((triple[k] as number) - lo) / (hi - lo));
      }
    } else {
      throw vectorError('OMNI_VECTOR_BAD_LUT', `Unknown keyword "${word}" (${at}).`);
    }
  }
  if (size === 0) throw vectorError('OMNI_VECTOR_BAD_LUT', 'The file has no LUT_3D_SIZE line.');
  if (values.length !== size ** 3 * 3) {
    throw vectorError(
      'OMNI_VECTOR_BAD_LUT',
      `A ${size}-point 3D LUT needs ${size ** 3} lines of values, found ${values.length / 3}.`,
    );
  }
  return { title, size, data: Float32Array.from(values) };
}

/** Write a `.cube` file for a color function over 0..1 (used to generate the example grade). */
export function writeCube(
  title: string,
  size: number,
  grade: (r: number, g: number, b: number) => [number, number, number],
): string {
  const lines = [`TITLE "${title}"`, `LUT_3D_SIZE ${size}`];
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const [x, y, z] = grade(r / (size - 1), g / (size - 1), b / (size - 1));
        lines.push(`${x.toFixed(6)} ${y.toFixed(6)} ${z.toFixed(6)}`);
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

/** A `.cube` file as an asset of kind "lut" that carries its text in a data: URI. */
export function lutAsset(cube: string): AssetRef {
  parseCube(cube);
  return dataAsset('lut', cube, 'text/plain');
}

/** The strip image of a LUT, opaque 8-bit RGBA. The caller owns it. */
export function lutStrip(env: DrawEnv, lut: Lut3D): Image {
  const { ck } = env;
  const { size } = lut;
  const width = size * size;
  const pixels = new Uint8Array(width * size * 4);
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const src = ((b * size + g) * size + r) * 3;
        const dst = (g * width + b * size + r) * 4;
        for (let k = 0; k < 3; k++) {
          pixels[dst + k] = Math.round(Math.min(1, Math.max(0, lut.data[src + k] as number)) * 255);
        }
        pixels[dst + 3] = 255;
      }
    }
  }
  const image = ck.MakeImage(
    {
      width,
      height: size,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Opaque,
      colorSpace: ck.ColorSpace.SRGB,
    },
    pixels,
    width * 4,
  );
  if (image === null) throw vectorError('OMNI_VECTOR_BAD_LUT', 'CanvasKit could not make an image from the LUT.');
  return image;
}
