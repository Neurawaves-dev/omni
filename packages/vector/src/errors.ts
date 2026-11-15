/**
 * Vector errors. Codes are OMNI_VECTOR_<NAME>; each has a fix hint and an
 * anchor in docs/agents/errors.md (a test checks both).
 */
import { type ErrorInfo, OmniError, type OmniErrorOptions } from '@omni/core';

export const VECTOR_ERRORS = {
  OMNI_VECTOR_BAD_PATH: {
    summary: 'SVG path data does not parse.',
    hint: 'Check the path for a stray character, a missing number or a command letter SVG does not define; the message gives the position.',
  },
  OMNI_VECTOR_BAD_SVG: {
    summary: 'An SVG document could not be imported.',
    hint: 'Pass the text of an SVG file with an <svg> root; the message names the element or attribute that failed.',
  },
  OMNI_VECTOR_NO_CANVASKIT: {
    summary: 'A node needs CanvasKit while the composition is evaluated, and it is not loaded yet.',
    hint: 'Call `await loadCanvasKit()` from @omni/render (the renderers do this for you) before evaluating compositions with path.bool nodes.',
  },
  OMNI_VECTOR_BAD_LUT: {
    summary: 'A .cube LUT file is malformed or not a 3D LUT.',
    hint: 'Use a 3D LUT: a LUT_3D_SIZE line (2 to 65) followed by size^3 lines of "r g b" values from 0 to 1, red changing fastest.',
  },
  OMNI_VECTOR_BAD_LOTTIE: {
    summary: 'A Lottie file is not valid animation JSON, or Skottie rejected it.',
    hint: 'Pass the JSON text of a Lottie (Bodymovin) export with v, fr, ip, op, w, h and layers.',
  },
  OMNI_VECTOR_ASSET_MISSING: {
    summary: 'A node uses an asset whose bytes this process does not have.',
    hint: 'Build the asset with lottieAsset(), lutAsset() or dataAsset() (a data: URI that travels with the composition), or call provideAsset(src, bytes), or loadVectorAssets(ir, { baseDir }) from @omni/vector/node, before rendering.',
  },
  OMNI_VECTOR_BAD_SHADER: {
    summary: 'An SkSL runtime effect failed to compile.',
    hint: 'Fix the SkSL source; the message includes the compiler output. Runtime effects use SkSL as documented for Skia: main(float2 xy) returns half4, and children are `uniform shader` values.',
  },
  OMNI_VECTOR_UNKNOWN_EFFECT: {
    summary: 'No effect with this name is registered.',
    hint: 'Use one of the built-in effects (grain, vignette, blur, glow, lut, chroma-key) or register your own with registerEffect().',
  },
  OMNI_VECTOR_DUPLICATE_EFFECT: {
    summary: 'An effect name is registered twice with different definitions.',
    hint: 'Pick a unique effect name.',
  },
  OMNI_VECTOR_BAD_EFFECT: {
    summary:
      'An effect definition is invalid: a bad name, a uniform that collides with a common prop, or an SkSL uniform list that does not match.',
    hint: 'Names are lower case with hyphens. Uniform names must not be common props (x, y, scale, opacity, ...) and must match the `uniform` lines of the SkSL.',
  },
  OMNI_VECTOR_DRAW_UNBOUND: {
    summary: 'A draw node has no paint function in this process.',
    hint: 'Build the composition with draw() in the module that renders it: functions do not travel in the IR. A serialized IR cannot draw its draw nodes elsewhere.',
  },
  OMNI_VECTOR_DRAW_FAILED: {
    summary: 'A draw node’s paint function threw.',
    hint: 'Paint functions must be pure and use only the canvas, ctx and deps. The cause is attached; Date.now, Math.random and timers are blocked while painting.',
  },
  OMNI_VECTOR_BAD_OP: {
    summary: 'A path boolean could not run, for example on an empty path, or CanvasKit returned no result.',
    hint: 'Give both paths valid closed shapes; open paths and degenerate shapes can make the operation fail.',
  },
  OMNI_VECTOR_BAD_TRANSITION: {
    summary: 'A transition or mask does not have exactly two children (from and to, or content and matte).',
    hint: 'Give the node two children in that order; wrap several nodes in a group.',
  },
} as const satisfies Record<string, ErrorInfo>;

export type VectorErrorCode = keyof typeof VECTOR_ERRORS;

/** A vector error with the catalog hint (or the given one). */
export function vectorError(code: VectorErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { ...options, hint: options.hint ?? VECTOR_ERRORS[code].hint });
}
