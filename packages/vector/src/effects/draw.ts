/**
 * The scope drawers for effects ("effect") and adjustment layers
 * ("adjust"). An effect scope's content arrives as one layer image; a
 * shader effect draws it through its SkSL program over the scope's box, a
 * native effect (blur, glow) draws it with Skia filters.
 */
import { type Box, type DrawEnv, intersectBox, isEmptyBox, type ScopeDrawer, type ScopeInputs } from '@omni/render';
import type { Image, Shader } from 'canvaskit-wasm';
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
  else (def as NativeEffect).draw(env, image, box, data.values, outputScale(env), deviceFrame(env, data.size));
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
  const [m0, m1, m2, m3, m4, m5] = region.matrix as [number, number, number, number, number, number];
  const [b0, b1, b2, b3, b4, b5] = env.base;
  // base · matrix as a 3x3 row-major matrix (a c e / b d f / 0 0 1).
  builder.transform([
    b0 * m0 + b2 * m1,
    b0 * m2 + b2 * m3,
    b0 * m4 + b2 * m5 + b4,
    b1 * m0 + b3 * m1,
    b1 * m2 + b3 * m3,
    b1 * m4 + b3 * m5 + b5,
    0,
    0,
    1,
  ]);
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
    const region = data.region === null ? null : regionPath(env, data.region, 'adjust');
    try {
      const reached = region === null || !isEmptyBox(intersectBox(ltrbBox(region.getBounds()), box));
      if (data.mix <= 0 || !reached) {
        canvas.drawImage(content, box.l, box.t, null);
        return;
      }
      if (region === null && data.mix >= 1) {
        drawEffect(env, data.fx, content, box);
        return;
      }
      const graded = renderToImage(env, box, (inner, local) => drawEffect(inner, data.fx, content, local));
      const from = imageShader(ck, content);
      const to = imageShader(ck, graded);
      const program = runtimeEffect(ck, CROSSFADE);
      const shader = program.makeShaderWithChildren(packUniforms(program, { progress: data.mix }), [from, to]);
      try {
        if (region === null) {
          drawShaderOver(env, shader, box);
          return;
        }
        // The picture as it was, with the graded mix replacing it inside the region. Both go into one layer,
        // so the replacement never reaches what lies under the adjusted content.
        canvas.saveLayer(undefined, Float32Array.of(box.l, box.t, box.r, box.b));
        canvas.drawImage(content, box.l, box.t, null);
        canvas.clipPath(region, ck.ClipOp.Intersect, true);
        drawShaderOver(env, shader, box, 'src');
        canvas.restore();
      } finally {
        shader.delete();
        from.delete();
        to.delete();
        graded.delete();
      }
    } finally {
      region?.delete();
    }
  },
};

const ltrbBox = (b: Float32Array): Box => ({
  l: b[0] as number,
  t: b[1] as number,
  r: b[2] as number,
  b: b[3] as number,
});
