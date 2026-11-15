/**
 * Layout errors. Codes are OMNI_LAYOUT_<NAME>; each has a fix hint and an
 * anchor in docs/agents/errors.md (a test checks both). Spec mistakes are
 * thrown when the composition is prepared; the others are reported per frame
 * by layoutReport() for checks (T17).
 */
import { type ErrorInfo, OmniError, type OmniErrorOptions } from '@omni/core';

export const LAYOUT_ERRORS = {
  OMNI_LAYOUT_BAD_SPEC: {
    summary: 'A node’s `layout` has an unknown key or a value of the wrong kind.',
    hint: 'Use the keys in docs/agents/layout.md: relations (below, above, leftOf, rightOf, alignX, alignY, centerIn, inside, aspect), margin, strength, safe, avoid, width, height, and grow, shrink, basis, alignSelf inside containers.',
  },
  OMNI_LAYOUT_UNKNOWN_TARGET: {
    summary: 'A relation names a node that does not exist, the node itself, or a parent without a layout box.',
    hint: 'Name another node by id, or use "frame" (the canvas), "safe" (the safe zone) or "parent".',
  },
  OMNI_LAYOUT_IN_FLOW: {
    summary: 'A node inside a row, column, stack or grid has relations, but its container places it.',
    hint: 'Put the relation on the container, or move the node out of the container.',
  },
  OMNI_LAYOUT_BAD_SAFE_ZONE: {
    summary: 'The root’s `layout.safeZone` is not a known preset or a rectangle inside the canvas.',
    hint: 'Use a preset from SAFE_ZONES (for example "tiktok", "reels", "shorts", "vertical", "youtube"), or { x, y, width, height } in canvas pixels.',
  },
  OMNI_LAYOUT_UNSATISFIABLE: {
    summary:
      'A required relation conflicts with other required relations, fixed sizes or raw positions; it was applied as strong.',
    hint: 'Remove one of the conflicting relations, give it a weaker strength, or leave out a size so layout can change it.',
  },
  OMNI_LAYOUT_UNSAFE: {
    summary: 'A node flagged `safe` cannot fit inside the safe zone, so part of it stays outside.',
    hint: 'Make the node smaller (or leave out its width so text can wrap), or relax a required relation that holds it outside.',
  },
  OMNI_LAYOUT_CLAMPED: {
    summary: 'A node flagged `safe` was moved or resized to stay inside the safe zone.',
    hint: 'Nothing to fix if this is intended; otherwise place the node inside the safe zone with relations.',
  },
  OMNI_LAYOUT_OVERLAP: {
    summary: 'Two nodes flagged `avoid` still overlap after the collision pass.',
    hint: 'Give them room: loosen a required relation or a fixed size that pins them together, or shrink one of them.',
  },
  OMNI_LAYOUT_UNSTABLE: {
    summary: 'Text or container sizes did not settle within 4 rounds of re-measuring, so the last round is used.',
    hint: 'Check for relations that make a wrapping text’s width depend on its own height.',
  },
} as const satisfies Record<string, ErrorInfo>;

export type LayoutErrorCode = keyof typeof LAYOUT_ERRORS;

/** A layout error with the catalog hint (or the given one). */
export function layoutError(code: LayoutErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { ...options, hint: options.hint ?? LAYOUT_ERRORS[code].hint });
}
