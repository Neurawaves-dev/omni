/**
 * The `mask` node: a track matte. Two children, the content and the matte
 * (not drawn itself). The content shows where the matte is opaque ("alpha")
 * or bright ("luma"); `invert` flips that, and `feather` softens the matte.
 */
import { BOOL, enumOf, NON_NEGATIVE, type NodeTypeDef } from '@omni/core';
import type { Box, ScopeDrawer } from '@omni/render';
import type { Image } from 'canvaskit-wasm';
import { vectorError } from './errors.ts';
import { imageShader, outputScale, packUniforms, renderToImage, runtimeEffect } from './skia.ts';
import { MATTE } from './transition/programs.ts';

export type MatteData = { mode: 'alpha' | 'luma'; invert: boolean; feather: number; size: [number, number] };

export const matteDrawer: ScopeDrawer = {
  kind: 'matte',
  draw(env, fx, { images, box }) {
    const data = fx.data as unknown as MatteData;
    if (images.length !== 2) {
      throw vectorError(
        'OMNI_VECTOR_BAD_TRANSITION',
        `A mask needs exactly two children (content, matte); this one has ${images.length}.`,
      );
    }
    const { ck, canvas } = env;
    const content = images[0] as Image;
    let matte = images[1] as Image;
    let feathered: Image | null = null;
    const sigma = data.feather * outputScale(env);
    if (sigma > 0) {
      feathered = renderToImage(env, box, (inner) => {
        const paint = new ck.Paint();
        const filter = ck.ImageFilter.MakeBlur(sigma, sigma, ck.TileMode.Decal, null);
        paint.setImageFilter(filter);
        inner.canvas.drawImage(matte, 0, 0, paint);
        filter.delete();
        paint.delete();
      });
      matte = feathered;
    }
    const program = runtimeEffect(ck, MATTE);
    const children = [imageShader(ck, content), imageShader(ck, matte)];
    const shader = program.makeShaderWithChildren(
      packUniforms(program, { luma: data.mode === 'luma' ? 1 : 0, invert: data.invert ? 1 : 0 }),
      children,
    );
    const paint = new ck.Paint();
    paint.setShader(shader);
    canvas.save();
    canvas.translate(box.l, box.t);
    canvas.drawRect(ck.LTRBRect(0, 0, box.r - box.l, box.b - box.t), paint);
    canvas.restore();
    paint.delete();
    shader.delete();
    for (const child of children) child.delete();
    feathered?.delete();
  },
  extent: (_env, _fx, content: Box | null) => content,
};

export const maskNode: NodeTypeDef = {
  type: 'mask',
  doc: 'A track matte. Two children: the content, then the matte (which is not drawn). The content shows where the matte is opaque (alpha) or bright (luma).',
  props: {
    mode: { type: enumOf('alpha', 'luma'), default: 'alpha' },
    invert: { type: BOOL, default: false, doc: 'Show the content where the matte is empty or dark instead.' },
    feather: {
      type: NON_NEGATIVE,
      default: 0,
      doc: 'Blur of the matte, as a standard deviation in composition pixels.',
    },
  },
  scope: (ctx) => {
    const data: MatteData = {
      mode: ctx.props.mode as 'alpha' | 'luma',
      invert: ctx.props.invert === true,
      feather: ctx.props.feather as number,
      size: [ctx.width, ctx.height],
    };
    return { kind: 'matte', data: data as never, mode: 'split' };
  },
};
