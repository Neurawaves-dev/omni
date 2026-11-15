/**
 * @omni/math: TeX to glyph outlines through MathJax 4 with term-by-term
 * morphs, geometry as a construction graph with labels kept clear of other
 * marks, and plots (axes, grids, number lines, function and parametric curves
 * with adaptive sampling and breaks at discontinuities, implicit curves by
 * marching squares, vector fields), all with draw-on animation.
 *
 * Importing this module registers its node types in @omni/core's default
 * registry (`registerMath(registry)` for another one) and adds itself to the
 * render worker modules, so parallel renders have them. Every node emits
 * plain path and ellipse ops, so no drawer is needed and browsers draw them
 * exactly as Node does. Browser-safe.
 */
import { defaultRegistry, type NodeTypeDef, type NodeTypeRegistry } from '@omni/core';
import { registerWorkerModule } from '@omni/render';
import '@omni/vector';
import { geometryNode } from './geometry/node.ts';
import { axesNode, gridNode, numberLineNode } from './plot/axes.ts';
import { fieldNode, functionNode, implicitNode, parametricNode } from './plot/curves.ts';
import { texNode } from './tex/node.ts';

/** The node types this package adds. */
export const MATH_NODE_TYPES: readonly NodeTypeDef[] = [
  texNode,
  geometryNode,
  axesNode,
  gridNode,
  numberLineNode,
  functionNode,
  parametricNode,
  implicitNode,
  fieldNode,
];

/** Register the math node types in `registry`. */
export function registerMath(registry: NodeTypeRegistry = defaultRegistry): void {
  for (const def of MATH_NODE_TYPES) registry.register(def);
}

registerMath(defaultRegistry);
registerWorkerModule(import.meta.url);

export * from './api.ts';
export { MATH_ERRORS, type MathErrorCode, mathError } from './errors.ts';
export { compileExpr, EXPR_FUNCTIONS, evalExpr, type Scope } from './expr.ts';
export {
  construct,
  ELEMENT_KINDS,
  type Element,
  type ElementKind,
  type Evaluated,
  type Num,
  type Shape,
} from './geometry/construct.ts';
export {
  type Box as LabelBox,
  type LabelRequest,
  type Obstacles,
  overlapScore,
  placeLabels,
} from './geometry/labels.ts';
export { type GeometryLabel, type GeometryState, geometryState } from './geometry/node.ts';
export { lerpJson } from './json-lerp.ts';
export { sampleFunctionPlot } from './plot/curves.ts';
export { niceStep, ticks } from './plot/frame.ts';
export { type Contours, marchingSquares } from './plot/implicit.ts';
export { type Sampled, type SampleOptions, sampleCurve } from './plot/sample.ts';
export { BUNDLED_FONT_RANGES } from './tex/fonts.ts';
export { layoutTex, type TexGlyph, type TexLayout } from './tex/layout.ts';
export { mathJaxSvg, TEX_PACKAGES } from './tex/mathjax.ts';
export {
  lcsPairs,
  morphTex,
  planTexMorph,
  type TexMorph,
  type TexMorphOptions,
  type TexMorphPair,
  type TexMorphPlan,
} from './tex/morph.ts';
export { decodeMorph, TEX_SOURCE, texPieces } from './tex/node.ts';
export type { Placement, TexPiece } from './tex/pieces.ts';
export { expandTerms } from './tex/shorthand.ts';
