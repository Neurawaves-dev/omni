/**
 * The scope drawers for effects ("effect") and adjustment layers
 * ("adjust"). An effect scope's content arrives as one layer image; a
 * shader effect draws it through its SkSL program over the scope's box, a
 * native effect (blur, glow) draws it with Skia filters.
 */
import type { Json, ScopeFx } from '@omni/core';
import type { Box, DrawEnv, ScopeDrawer, ScopeInputs } from '@omni/render';
import type { Image, Shader } from 'canvaskit-wasm';
import { vectorError } from '../errors.ts';
import { lutStrip, parseCube } from '../lut.ts';
import { assetText } from '../resources.ts';
import {
  deviceFrame,
  drawShaderOver,
  frameSizeOf,
  imageShader,
  outputScale,
  packUniforms,
  renderToImage,
  runtimeEffect,
} from '../skia.ts';
import { CROSSFADE } from '../transition/programs.ts';
import { type AdjustData, type EffectData, effectDef } from './registry.ts';
import { isShaderEffect, type NativeEffect, type ShaderEffect } from './types.ts';

/** The LUT strip for a content key, kept in the backend's image store. Its height is the LUT size. */
function lutImage(env: DrawEnv, key: string): Image {
  const id = `vector:lut:${key}`;
  if (!env.images.has(id)) env.images.adopt(id, id, lutStrip(env, parseCube(assetText(key))));
  return env.images.get(id, id).image;
}

function drawShaderEffect(env: DrawEnv, def: ShaderEffect, data: EffectData, image: Image, box: Box): void {
  const { ck } = env;
  const program = runtimeEffect(ck, def.sksl);
  const frame = deviceFrame(env, data.size);
  const reserved: Record<string, number | readonly number[]> = {
    u_frame: [frame.l - box.l, frame.t - box.t, frame.w, frame.h],
    u_scale: outputScale(env),
    u_size: [box.r - box.l, box.b - box.t],
  };
  const children: Shader[] = [imageShader(ck, image, def.sampling ?? 'nearest')];
  for (const [prop, kind] of Object.entries(def.assets ?? {})) {
    if (kind === 'lut') {
      const strip = lutImage(env, data.res[prop] as string);
      reserved.u_lut_size = strip.height();
      children.push(imageShader(ck, strip, 'linear'));
    }
  }
  const shader = program.makeShaderWithChildren(packUniforms(program, { ...data.values, ...reserved }), children);
  drawShaderOver(env, shader, box);
  shader.delete();
  for (const child of children) child.delete();
}

/** Draw one effect's result for `image` onto env.canvas at `box`. */
export function drawEffect(env: DrawEnv, data: EffectData, image: Image, box: Box): void {
  const def = effectDef(data.effect);
  if (isShaderEffect(def)) drawShaderEffect(env, def, data, image, box);
  else (def as NativeEffect).draw(env, image, box, data.values, outputScale(env));
}

const asBox = (f: { l: number; t: number; w: number; h: number }): Box => ({
  l: f.l,
  t: f.t,
  r: f.l + f.w,
  b: f.t + f.h,
});

export const effectDrawer: ScopeDrawer = {
  kind: 'effect',
  extent(env, fx, content) {
    const data = fx.data as unknown as EffectData;
    const def = effectDef(data.effect);
    if (def.coverage === 'frame') return asBox(deviceFrame(env, frameSizeOf(fx.data)));
    if (content === null) return null;
    if (isShaderEffect(def)) return content;
    const pad = (def as NativeEffect).pad(data.values, outputScale(env));
    return { l: content.l - pad, t: content.t - pad, r: content.r + pad, b: content.b + pad };
  },
  draw(env, fx, inputs) {
    drawEffect(env, fx.data as unknown as EffectData, inputs.images[0] as Image, inputs.box);
  },
};

function regionPath(env: DrawEnv, region: NonNullable<AdjustData['region']>, id: string) {
  const { ck } = env;
  const builder = new ck.PathBuilder();
  if (region.shape === 'path') {
    builder.addPath(env.paths.get(region.d, id));
    builder.setFillType(region.fillRule === 'evenodd' ? ck.FillType.EvenOdd : ck.FillType.Winding);
  } else {
    const r = Float32Array.of(region.x, region.y, region.x + region.width, region.y + region.height);
    if (region.shape === 'ellipse') builder.addOval(r, false, 0);
    else if (region.radii.some((v) => v > 0)) {
      const [a, b, c, d] = region.radii;
      builder.addRRect(
        Float32Array.of(r[0] as number, r[1] as number, r[2] as number, r[3] as number, a, a, b, b, c, c, d, d),
        false,
      );
    } else builder.addRect(r, false);
  }
  const m = region.matrix;
  const base = env.base;
  // base · matrix as a 3x3 row-major matrix (a c e / b d f / 0 0 1).
  const a = base[0] * m[0]! + base[2] * m[1]!;
  const b = base[1] * m[0]! + base[3] * m[1]!;
  const c = base[0] * m[2]! + base[2] * m[3]!;
  const d = base[1] * m[2]! + base[3] * m[3]!;
  const e = base[0] * m[4]! + base[2] * m[5]! + base[4];
  const f = base[1] * m[4]! + base[3] * m[5]! + base[5];
  builder.transform([a, c, e, b, d, f, 0, 0, 1]);
  return builder.detachAndDelete();
}

export const adjustDrawer: ScopeDrawer = {
  kind: 'adjust',
  extent(env, fx, content) {
    const data = fx.data as unknown as AdjustData;
    const def = effectDef(data.fx.effect);
    if (def.coverage === 'frame') return asBox(deviceFrame(env, data.size));
    if (content === null) return null;
    if (isShaderEffect(def)) return content;
    const pad = (def as NativeEffect).pad(data.fx.values, outputScale(env));
    return { l: content.l - pad, t: content.t - pad, r: content.r + pad, b: content.b + pad };
  },
  draw(env, fx, inputs: ScopeInputs) {
    const data = fx.data as unknown as AdjustData;
    const { ck, canvas } = env;
    const { box } = inputs;
    const content = inputs.images[0] as Image;
    // The picture as it was, then the graded picture over the region.
    canvas.drawImage(content, box.l, box.t, null);
    if (data.mix <= 0) return;
    const graded = renderToImage(env, box, (inner, local) => drawEffect(inner, data.fx, content, local));
    try {
      const from = imageShader(ck, content);
      const to = imageShader(ck, graded);
      const program = runtimeEffect(ck, CROSSFADE);
      const shader = program.makeShaderWithChildren(packUniforms(program, { progress: data.mix }), [from, to]);
      canvas.save();
      if (data.region !== null) {
        const path = regionPath(env, data.region, 'adjust');
        canvas.clipPath(path, ck.ClipOp.Intersect, true);
        path.delete();
      }
      drawShaderOver(env, shader, box, 'src');
      canvas.restore();
      shader.delete();
      from.delete();
      to.delete();
    } finally {
      graded.delete();
    }
  },
};

export type { Json, ScopeFx };
