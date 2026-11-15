/**
 * @omni/vector: path booleans and morphs, SVG import, Lottie through Skottie,
 * SkSL effects (grain, vignette, blur, glow, LUT grading, chroma key and your
 * own), transitions between two subtrees, track mattes, adjustment layers and
 * the inline raw `draw` node.
 *
 * Importing this module registers its node types in @omni/core's default
 * registry (`registerVector(registry)` for another one), its drawers in
 * @omni/render's, the morph as the interpolator for `path.d` keyframes, and
 * itself as a render worker module, so parallel renders have all of them.
 * Browser-safe; file loading helpers are in @omni/vector/node.
 */
import { BUILTIN_NODE_TYPES, defaultRegistry, type NodeTypeRegistry, setPathInterpolator } from '@omni/core';
import { registerCustomDrawer, registerScopeDrawer, registerWorkerModule } from '@omni/render';
import { drawDrawer, drawNode } from './draw.ts';
import { adjustDrawer, effectDrawer } from './effects/draw.ts';
import { registerEffectNodes } from './effects/registry.ts';
import { lottieDrawer, lottieNode } from './lottie.ts';
import { maskNode, matteDrawer } from './matte.ts';
import { morphPaths } from './path/morph.ts';
import { pathBoolNode } from './path/ops.ts';
import { transitionDrawer, transitionNode } from './transition/transition.ts';

const pathType = BUILTIN_NODE_TYPES.find((t) => t.type === 'path');
const pathBoolType = pathBoolNode(pathType as NonNullable<typeof pathType>);

/** Register the vector node types in `registry`: effects, mask, transition, lottie, draw and path.bool. */
export function registerVector(registry: NodeTypeRegistry = defaultRegistry): void {
  registerEffectNodes(registry);
  for (const def of [maskNode, transitionNode, lottieNode, drawNode, pathBoolType]) registry.register(def);
}

registerScopeDrawer(effectDrawer);
registerScopeDrawer(adjustDrawer);
registerScopeDrawer(matteDrawer);
registerScopeDrawer(transitionDrawer);
registerScopeDrawer(drawDrawer);
registerCustomDrawer(lottieDrawer);
setPathInterpolator((a, b, u) => morphPaths(a, b, u));
registerVector(defaultRegistry);
registerWorkerModule(import.meta.url);

export * from './api.ts';
export { type DrawContext, type DrawInput, draw, type PaintFn } from './draw.ts';
export {
  type EffectData,
  effectDef,
  effectNames,
  registerEffect,
  registerEffectNodes,
} from './effects/registry.ts';
export type {
  BoolUniform,
  ColorUniform,
  EffectDef,
  EffectValues,
  FloatUniform,
  NativeEffect,
  ShaderEffect,
  Uniform,
  Vec2Uniform,
  Vec2Uniform as Vec2,
} from './effects/types.ts';
export { VECTOR_ERRORS, type VectorErrorCode, vectorError } from './errors.ts';
export { type LottieInfo, lottieAsset, lottieInfo, lottiePlayback } from './lottie.ts';
export { type Lut3D, lutAsset, parseCube, writeCube } from './lut.ts';
export {
  type Affine,
  type Contour,
  contourBounds,
  cubicAt,
  flattenContour,
  formatContours,
  parsePath,
  type Seg,
  transformContours,
} from './path/data.ts';
export { type Morph, type MorphOptions, morph, morphPaths } from './path/morph.ts';
export { PATH_OPS, type PathOpName, pathOp } from './path/ops.ts';
export { dataAsset, provideAsset } from './resources.ts';
export { importSvg, type SvgImport, type SvgOptions } from './svg/import.ts';
export { TRANSITION_KINDS, type TransitionKind } from './transition/transition.ts';
