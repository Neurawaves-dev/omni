/**
 * Builders for the vector node types. Each returns a NodeSpec, like `rect()`
 * and `group()` in @omni/core; every prop accepts a constant, an animation
 * (`tween`, `keyframes`, ...) or an expression function.
 */
import {
  type Animatable,
  type ClipInput,
  type ColorInput,
  type CommonProps,
  type NodeInput,
  type NodeSpec,
  node,
  type PaintInput,
} from '@omni/core';
import { importSvg, type SvgOptions } from './svg/import.ts';

type Base = NodeInput & CommonProps;
type Extra = Record<string, unknown>;

const make = (type: string, input: object): NodeSpec => node(type, input as NodeInput & Extra);

/** Props of an effect node: the effect's uniforms (by name) and a clip. */
export type FxInput = Base & { clip?: Animatable<ClipInput | null> } & Record<string, unknown>;

/** Apply the effect `name` to the node's children: `fx('blur', { radius: 12, children: [...] })`. */
export const fx = (name: string, input: FxInput = {}): NodeSpec => make(`fx.${name}`, input);

/** An adjustment layer: apply the effect `name` to everything drawn before it in the same parent. */
export const adjust = (name: string, input: FxInput & { region?: Animatable<ClipInput | null> } = {}): NodeSpec =>
  make(`adjust.${name}`, input);

export type GrainInput = Base & {
  clip?: Animatable<ClipInput | null>;
  amount?: Animatable<number>;
  size?: Animatable<number>;
  /** Changes the pattern. Default: the frame number, so the grain moves; give a number for still grain. */
  phase?: Animatable<number>;
  mono?: Animatable<boolean>;
};
export const grain = (input: GrainInput = {}): NodeSpec =>
  make('fx.grain', { phase: (ctx: { frame: number }) => ctx.frame, ...input });

export type VignetteInput = Base & {
  clip?: Animatable<ClipInput | null>;
  amount?: Animatable<number>;
  radius?: Animatable<number>;
  softness?: Animatable<number>;
  roundness?: Animatable<number>;
  center?: Animatable<[number, number]>;
  color?: Animatable<ColorInput>;
};
export const vignette = (input: VignetteInput = {}): NodeSpec => make('fx.vignette', input);

export type BlurInput = Base & { clip?: Animatable<ClipInput | null>; radius?: Animatable<number> };
export const blur = (input: BlurInput = {}): NodeSpec => make('fx.blur', input);

export type GlowInput = Base & {
  clip?: Animatable<ClipInput | null>;
  radius?: Animatable<number>;
  intensity?: Animatable<number>;
  threshold?: Animatable<number>;
};
export const glow = (input: GlowInput = {}): NodeSpec => make('fx.glow', input);

export type LutInput = Base & {
  clip?: Animatable<ClipInput | null>;
  /** An id in composition.assets of kind "lut" (see lutAsset). */
  lut: Animatable<string>;
  intensity?: Animatable<number>;
};
export const lutGrade = (input: LutInput): NodeSpec => make('fx.lut', input);

export type ChromaKeyInput = Base & {
  clip?: Animatable<ClipInput | null>;
  key?: Animatable<ColorInput>;
  similarity?: Animatable<number>;
  smoothness?: Animatable<number>;
  spill?: Animatable<number>;
};
export const chromaKey = (input: ChromaKeyInput = {}): NodeSpec => make('fx.chroma-key', input);

export type MaskInput = Base & {
  mode?: Animatable<'alpha' | 'luma'>;
  invert?: Animatable<boolean>;
  feather?: Animatable<number>;
};
/** A track matte: `content` shows where `matte` is opaque (alpha) or bright (luma). The matte itself is not drawn. */
export const mask = (content: NodeSpec, matte: NodeSpec, input: MaskInput = {}): NodeSpec =>
  make('mask', { ...input, children: [content, matte] });

export type TransitionInput = Base & {
  kind?: Animatable<'crossfade' | 'wipe' | 'push' | 'zoom' | 'shape'>;
  progress?: Animatable<number>;
  angle?: Animatable<number>;
  softness?: Animatable<number>;
  amount?: Animatable<number>;
  shape?: Animatable<'circle' | 'square' | 'diamond' | 'star' | 'path'>;
  shapePath?: Animatable<string>;
  origin?: Animatable<[number, number]>;
};
/** A transition from the scene `from` to the scene `to`; animate `progress` from 0 to 1. */
export const transition = (from: NodeSpec, to: NodeSpec, input: TransitionInput = {}): NodeSpec =>
  make('transition', { ...input, children: [from, to] });

export type LottieInput = Base & {
  /** An id in composition.assets of kind "lottie" (see lottieAsset). */
  asset: Animatable<string>;
  /** The Lottie frame to show; see lottiePlayback. */
  frame?: Animatable<number>;
  width?: Animatable<number | null>;
  height?: Animatable<number | null>;
};
export const lottie = (input: LottieInput): NodeSpec => make('lottie', input);

export type PathBoolInput = Base & {
  a: Animatable<string>;
  b: Animatable<string>;
  op?: Animatable<'union' | 'intersect' | 'difference' | 'xor' | 'reverse-difference'>;
  fill?: Animatable<PaintInput | null>;
  fillRule?: Animatable<'nonzero' | 'evenodd'>;
} & Record<string, unknown>;
/** A path boolean of two paths, drawn like a path. */
export const pathBool = (input: PathBoolInput): NodeSpec => make('path.bool', input);

/** An SVG document as a group of nodes (see importSvg for the size, origin and warnings it also gives). */
export const svg = (text: string, options?: SvgOptions): NodeSpec => importSvg(text, options).node;
