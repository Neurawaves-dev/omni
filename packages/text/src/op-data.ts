/**
 * The data of a `custom` op of kind "text": everything the drawer needs,
 * resolved at evaluation time, in the node's local coordinates. It is plain
 * JSON, so frames stay inspectable and the layer cache can compare them.
 */
import type { Mat2D, Paint, Rect } from '@omni/core';
import type { ParagraphSpec } from './paragraph.ts';
import type { UnitKind } from './units.ts';

export type TextStroke = { paint: Paint; width: number; join: 'miter' | 'round' | 'bevel' };

/**
 * How the glyphs are drawn this frame:
 * - static: every run once, at rest;
 * - units: each unit's glyphs under its own matrix and opacity;
 * - clip: every run once, clipped to the revealed units' rects (all fully visible);
 * - mask: every run once into a layer, masked by each unit's rects at its opacity;
 * - path: glyphs placed along a path with one RSXform each.
 */
export type TextDrawMode = 'static' | 'units' | 'clip' | 'mask' | 'path';

export type TextUnitDraw = { i: number; m: Mat2D; o: number };

/** A revealed unit in clip and mask modes: its text range, opacity and rects (node-local). */
export type TextMaskEntry = { s: number; e: number; a: number; rects: Rect[] };

export type TextOpData = {
  v: 1;
  spec: ParagraphSpec;
  /** Where the paragraph's top-left corner sits in the node's local space. */
  origin: [number, number];
  /** The layout box (anchor and alignment apply to it), node-local. */
  box: Rect;
  /** Bounds of every pixel the op can touch, node-local; null when nothing draws. */
  ink: Rect | null;
  /** First span's font size after auto-fit. */
  size: number;
  /** Fill of each span, or null for no fill. */
  fills: (Paint | null)[];
  stroke: TextStroke | null;
  mode: TextDrawMode;
  /** Unit kind of units, clip and mask modes. */
  by?: UnitKind;
  units?: TextUnitDraw[];
  mask?: TextMaskEntry[];
  /** Path mode: four RSXform numbers and an opacity per glyph, in run order. */
  path?: { xf: number[]; a: number[] };
  lines: number;
  /** Auto-fit could not fit even at minSize, or maxLines cut the text. */
  overflow: boolean;
};
