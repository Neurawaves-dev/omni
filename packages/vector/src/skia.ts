/**
 * CanvasKit helpers shared by the vector drawers: compiled SkSL programs,
 * image shaders over layer images, uniform packing, and drawing a shader
 * over a device box. Browser-safe.
 */
import type { Json } from '@omni/core';
import type { Box, DrawEnv } from '@omni/render';
import type { CanvasKit, Image, RuntimeEffect, Shader } from 'canvaskit-wasm';
import { vectorError } from './errors.ts';

const programs = new WeakMap<CanvasKit, Map<string, RuntimeEffect>>();

/** Compile SkSL once per CanvasKit instance. Throws OMNI_VECTOR_BAD_SHADER with the compiler output. */
export function runtimeEffect(ck: CanvasKit, sksl: string): RuntimeEffect {
  let byCk = programs.get(ck);
  if (byCk === undefined) {
    byCk = new Map();
    programs.set(ck, byCk);
  }
  const cached = byCk.get(sksl);
  if (cached !== undefined) return cached;
  let problem = '';
  const effect = ck.RuntimeEffect.Make(sksl, (message) => {
    problem = message;
  });
  if (effect === null) {
    throw vectorError('OMNI_VECTOR_BAD_SHADER', `SkSL did not compile: ${problem.trim() || 'no message'}`, {
      details: { sksl: sksl.length > 400 ? `${sksl.slice(0, 400)}...` : sksl },
    });
  }
  byCk.set(sksl, effect);
  return effect;
}

/** A shader that reads `image` pixel for pixel (nearest) or filtered (linear); outside the image it is transparent. */
export function imageShader(ck: CanvasKit, image: Image, filter: 'nearest' | 'linear' = 'nearest'): Shader {
  return image.makeShaderOptions(
    ck.TileMode.Decal,
    ck.TileMode.Decal,
    filter === 'linear' ? ck.FilterMode.Linear : ck.FilterMode.Nearest,
    ck.MipmapMode.None,
  );
}

/** What a uniform's value can be in effect data: a number, or a list of numbers. */
export type UniformValue = number | readonly number[];

/** Lay out values by uniform name into the float array a compiled effect expects. Missing names stay 0. */
export function packUniforms(
  effect: RuntimeEffect,
  values: Readonly<Record<string, UniformValue | undefined>>,
): Float32Array {
  const out = new Float32Array(effect.getUniformFloatCount());
  const count = effect.getUniformCount();
  for (let i = 0; i < count; i++) {
    const name = effect.getUniformName(i);
    const uniform = effect.getUniform(i);
    const value = values[name];
    if (value === undefined) continue;
    const size = uniform.rows * uniform.columns;
    if (typeof value === 'number') out[uniform.slot] = value;
    else for (let k = 0; k < size && k < value.length; k++) out[uniform.slot + k] = value[k] as number;
  }
  return out;
}

/**
 * Where the composition's frame sits in `env`'s device pixels: left, top, width, height. The output
 * scale and any layer offset are in env.base; rotation in it is not supported (it never has any).
 */
export function deviceFrame(
  env: DrawEnv,
  size: readonly [number, number],
): { l: number; t: number; w: number; h: number } {
  const b = env.base;
  return { l: b[4], t: b[5], w: size[0] * b[0], h: size[1] * b[3] };
}

/** Device pixels per composition pixel. */
export function outputScale(env: DrawEnv): number {
  return Math.abs(env.base[0]);
}

export function frameSizeOf(data: Json): [number, number] {
  const size = (data as { size?: unknown }).size;
  if (Array.isArray(size) && size.length === 2) return [Number(size[0]), Number(size[1])];
  return [1, 1];
}

/** Draw `shader` over `box` (device pixels) with the default blend, in box-local coordinates. */
export function drawShaderOver(env: DrawEnv, shader: Shader, box: Box, blend?: 'src' | 'srcover'): void {
  const { ck, canvas } = env;
  const paint = new ck.Paint();
  paint.setAntiAlias(false);
  paint.setShader(shader);
  paint.setBlendMode(blend === 'src' ? ck.BlendMode.Src : ck.BlendMode.SrcOver);
  canvas.save();
  canvas.translate(box.l, box.t);
  canvas.drawRect(ck.LTRBRect(0, 0, box.r - box.l, box.b - box.t), paint);
  canvas.restore();
  paint.delete();
}

/** Run `draw` against a new transparent surface covering `box`, and return what it drew as an image. */
export function renderToImage(env: DrawEnv, box: Box, draw: (inner: DrawEnv, local: Box) => void): Image {
  const width = box.r - box.l;
  const height = box.b - box.t;
  const surface = env.makeSurface(width, height);
  if (surface === null) throw vectorError('OMNI_VECTOR_BAD_SHADER', `Could not create a ${width}x${height} surface.`);
  try {
    const canvas = surface.getCanvas();
    canvas.clear(env.ck.Color4f(0, 0, 0, 0));
    const [a, b, c, d, e, f] = env.base;
    const base: [number, number, number, number, number, number] = [a, b, c, d, e - box.l, f - box.t];
    draw({ ...env, canvas, base, width, height }, { l: 0, t: 0, r: width, b: height });
    return surface.makeImageSnapshot();
  } finally {
    surface.delete();
  }
}
