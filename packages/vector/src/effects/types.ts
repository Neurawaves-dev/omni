import type { ColorInput } from '@omni/core';
import type { Box, DrawEnv } from '@omni/render';
import type { Image } from 'canvaskit-wasm';

export type FloatUniform = { type: 'float'; default: number; min?: number; max?: number; doc?: string };
export type Vec2Uniform = { type: 'vec2'; default: readonly [number, number]; doc?: string };
export type ColorUniform = { type: 'color'; default: ColorInput; doc?: string };
export type BoolUniform = { type: 'bool'; default: boolean; doc?: string };

/** One uniform of an effect. Each becomes a prop of the same name on the effect's node types. */
export type Uniform = FloatUniform | Vec2Uniform | ColorUniform | BoolUniform;

/** Uniform values as the draw op carries them: floats and bools (0 or 1) as numbers, vec2 and colors as lists. */
export type EffectValues = Readonly<Record<string, number | readonly number[]>>;

type Common = {
  /** Lower case with hyphens, for example "chroma-key". The node types are `fx.<name>` and `adjust.<name>`. */
  name: string;
  doc?: string;
  uniforms: Readonly<Record<string, Uniform>>;
  /**
   * "content" (default): the result covers what the content covers. "frame": the effect
   * draws over the whole frame whatever the content covers (grain, vignette).
   */
  coverage?: 'content' | 'frame';
};

/**
 * An SkSL effect. The program reads the content through `uniform shader src;` and may declare
 * `uniform` values named after the effect's uniforms (floats, float2, half4 for colors), plus these
 * reserved ones that the renderer fills in: `float4 u_frame` (the composition frame as left, top,
 * width, height in the shader's pixel coordinates), `float u_scale` (device pixels per composition
 * pixel) and `float2 u_size` (the size of the shader's area in pixels).
 */
export type ShaderEffect = Common & {
  sksl: string;
  /**
   * Props that name composition assets. Each is read as a child shader declared in the SkSL after
   * `src`, in this order; "lut" gives the strip image of a `.cube` file and sets `float u_lut_size`.
   */
  assets?: Readonly<Record<string, 'lut'>>;
  /** How `src` is sampled: "nearest" (default, pixel for pixel) or "linear". */
  sampling?: 'nearest' | 'linear';
};

/** Where the composition frame sits in device pixels: left, top, width, height. */
export type FrameBox = { l: number; t: number; w: number; h: number };

/** An effect drawn by its own code: Skia's native filters and shaders, or SkSL with extra inputs (grain's noise). */
export type NativeEffect = Common & {
  /** Composition pixels the effect reaches beyond the content. */
  pad(values: EffectValues, scale: number): number;
  /** Draw the content image (covering `box` in device pixels) with the effect onto env.canvas. */
  draw(env: DrawEnv, image: Image, box: Box, values: EffectValues, scale: number, frame: FrameBox): void;
};

export type EffectDef = ShaderEffect | NativeEffect;

export const isShaderEffect = (def: EffectDef): def is ShaderEffect => 'sksl' in def;
