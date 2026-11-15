/**
 * Glyphs placed in a node's local pixels and grouped into drawable pieces:
 * one path per color and opacity. A placement is the font size (pixels per
 * em) and the anchor, the point of the expression's box that sits on the
 * node's origin (0.5, 0.5 is the center, like text).
 */
import { type Affine, type Contour, formatContours, transformContours } from '@omni/vector';
import type { TexGlyph, TexLayout } from './layout.ts';

export type Placement = { size: number; anchorX: number; anchorY: number };

/** A drawable part of an expression: path data in local pixels with a color blend and an opacity. */
export type TexPiece = {
  d: string;
  /** Color at the start and the end of a morph (CSS or hex), or null for the node's fill. */
  from: string | null;
  to: string | null;
  /** How far the color has gone from `from` to `to`. */
  mix: number;
  opacity: number;
};

/** Decimal places of path data in local pixels. */
export const DECIMALS = 3;

/** The matrix from a layout's expression space to local pixels. */
export function placementMatrix(layout: TexLayout, p: Placement): Affine {
  const s = p.size / 1000;
  const ox = layout.box.x + p.anchorX * layout.box.width;
  const oy = layout.box.y + p.anchorY * layout.box.height;
  return [s, 0, 0, s, -ox * s, -oy * s];
}

/** A glyph's contours in local pixels. */
export const placeGlyph = (g: TexGlyph, m: Affine): Contour[] => transformContours(g.contours, m);

/** The color of a glyph: its \color, else the color of the innermost term that `colors` names, else null (fill). */
export function glyphColor(g: TexGlyph, colors: Readonly<Record<string, string>>): string | null {
  if (g.color !== null) return g.color;
  for (let i = g.ids.length - 1; i >= 0; i--) {
    const c = colors[g.ids[i] as string];
    if (c !== undefined) return c;
  }
  return null;
}

type Bucket = {
  from: string | null;
  to: string | null;
  mix: number;
  opacity: number;
  contours: Contour[];
  /** Path data that is already formatted (morph output), drawn after the contours. */
  paths: string[];
};

/** Collects contours into pieces keyed by color and opacity, in first-seen order. */
export class PieceBuilder {
  readonly #buckets = new Map<string, Bucket>();

  #bucket(from: string | null, to: string | null, mix: number, opacity: number): Bucket {
    const m = from === to ? 0 : mix;
    const key = `${from}\u0000${to}\u0000${m}\u0000${opacity}`;
    let bucket = this.#buckets.get(key);
    if (bucket === undefined) {
      bucket = { from, to, mix: m, opacity, contours: [], paths: [] };
      this.#buckets.set(key, bucket);
    }
    return bucket;
  }

  add(contours: readonly Contour[], from: string | null, to: string | null, mix: number, opacity: number): void {
    if (opacity <= 0 || contours.length === 0) return;
    const bucket = this.#bucket(from, to, mix, opacity);
    for (const c of contours) bucket.contours.push(c);
  }

  addPath(d: string, from: string | null, to: string | null, mix: number, opacity: number): void {
    if (opacity <= 0 || d === '') return;
    this.#bucket(from, to, mix, opacity).paths.push(d);
  }

  pieces(): TexPiece[] {
    return [...this.#buckets.values()].map((b) => ({
      d: formatContours(b.contours, DECIMALS) + b.paths.join(''),
      from: b.from,
      to: b.to,
      mix: b.mix,
      opacity: b.opacity,
    }));
  }
}

const CACHE_LIMIT = 256;
const cache = new Map<string, TexPiece[]>();

/** The pieces of a still expression, cached by layout, placement and term colors. */
export function staticPieces(layout: TexLayout, p: Placement, colors: Readonly<Record<string, string>>): TexPiece[] {
  const key = `${layout.display ? 'D' : 'T'}${p.size}|${p.anchorX}|${p.anchorY}|${JSON.stringify(colors)}|${layout.tex}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const m = placementMatrix(layout, p);
  const builder = new PieceBuilder();
  for (const g of layout.glyphs) {
    const color = glyphColor(g, colors);
    builder.add(placeGlyph(g, m), color, color, 0, 1);
  }
  const pieces = builder.pieces();
  cache.set(key, pieces);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  return pieces;
}
