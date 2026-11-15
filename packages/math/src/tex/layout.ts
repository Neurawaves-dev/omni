/**
 * A TeX expression as a list of glyphs: MathJax's SVG output walked once,
 * every <path> and <rect> turned into cubic contours in expression space
 * (MathJax units, 1000 per em, y down, the baseline at y = 0), with the term
 * ids (\cssId) around it and its \color. Layouts are cached by the TeX source
 * and the display flag, so each expression is converted once per thread.
 */
import { type Affine, type Contour, contourBounds, parsePath, transformContours } from '@omni/vector';
import { mathError } from '../errors.ts';
import { type Clip, clipContours } from './clip.ts';
import { adaptor, type MathJaxNode, texToSvg } from './mathjax.ts';
import { expandTerms } from './shorthand.ts';
import { compose, IDENTITY_AFFINE, parseTransform } from './transform.ts';

export type Box = { x: number; y: number; width: number; height: number };

export type TexGlyph = {
  /** Position in reading order (MathJax's document order). */
  index: number;
  /** What the glyph shows: its character code (MathJax's data-c), or "rect" for rules (fraction bars, radicals). */
  key: string;
  /** The glyph's own outline before positioning (path data in font units, or the rule's size): equal shapes are equal strings. */
  shape: string;
  /** Contours in expression space. */
  contours: Contour[];
  /** [minX, minY, maxX, maxY] in expression space. */
  bounds: [number, number, number, number];
  /** The ids of the terms around the glyph, outermost first. */
  ids: string[];
  /** The color \color gave it, or null for the node's fill. */
  color: string | null;
  /** Uniform scale from font units to expression space (0.707 for a superscript, 1 at the base size). */
  scale: number;
};

export type TexLayout = {
  /** The TeX given, before the {{id: ...}} shorthand was expanded. */
  tex: string;
  display: boolean;
  /** MathJax's viewBox: the expression's box in expression space. */
  box: Box;
  glyphs: TexGlyph[];
  /** Term ids in order of first appearance. */
  terms: string[];
};

type Walk = { glyphs: TexGlyph[]; terms: string[] };

const attr = (node: MathJaxNode, name: string): string | null => {
  const v = adaptor.getAttribute(node, name) as unknown;
  return typeof v === 'string' && v !== '' ? v : null;
};

const num = (node: MathJaxNode, name: string): number => {
  const v = Number(attr(node, name) ?? 0);
  return Number.isFinite(v) ? v : 0;
};

const isColor = (v: string | null): v is string => v !== null && v !== 'currentColor' && v !== 'none';

function addGlyph(
  w: Walk,
  key: string,
  original: string,
  local: Contour[],
  m: Affine,
  ids: string[],
  color: string | null,
  clip: Clip | null,
): void {
  let shape = original;
  let contours = transformContours(local, m);
  let bounds = contourBounds(contours);
  if (bounds === null) return;
  if (
    clip !== null &&
    !(bounds[0] >= clip[0] && bounds[1] >= clip[1] && bounds[2] <= clip[2] && bounds[3] <= clip[3])
  ) {
    contours = clipContours(contours, clip);
    bounds = contourBounds(contours);
    if (bounds === null) return;
    // A clipped piece is its own shape: it only ever moves onto an identical piece.
    shape = `clip ${clip.join(' ')} ${m.join(' ')} ${shape}`;
  }
  w.glyphs.push({
    index: w.glyphs.length,
    key,
    shape,
    contours,
    bounds,
    ids,
    color,
    scale: Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])),
  });
}

type Scope = { m: Affine; ids: string[]; color: string | null; clip: Clip | null };

/** The viewport of a nested <svg>: its matrix (x, y and the viewBox scale) and its clip in expression space. */
function viewport(node: MathJaxNode, outer: Affine, clip: Clip | null): { m: Affine; clip: Clip | null } {
  const x = num(node, 'x');
  const y = num(node, 'y');
  const width = attr(node, 'width') === null ? null : num(node, 'width');
  const height = attr(node, 'height') === null ? null : num(node, 'height');
  const vb = (attr(node, 'viewBox') ?? '')
    .split(/[\s,]+/)
    .filter((s) => s !== '')
    .map(Number);
  let m = compose(outer, [1, 0, 0, 1, x, y]);
  let box: Clip | null = width !== null && height !== null ? [0, 0, width, height] : null;
  if (vb.length === 4 && vb.every(Number.isFinite) && (vb[2] as number) > 0 && (vb[3] as number) > 0) {
    const [vx, vy, vw, vh] = vb as [number, number, number, number];
    const sx = width === null ? 1 : width / vw;
    const sy = height === null ? 1 : height / vh;
    // MathJax keeps the aspect ratio of every viewBox it writes, so xMidYMid meet is a plain scale.
    const s = Math.min(sx, sy);
    m = compose(m, [s, 0, 0, s, -vx * s, -vy * s]);
    box = [vx, vy, vx + vw, vy + vh];
  }
  if (box === null) return { m, clip };
  const [ax, ay] = apply(m, box[0], box[1]);
  const [bx, by] = apply(m, box[2], box[3]);
  const own: Clip = [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
  return {
    m,
    clip:
      clip === null
        ? own
        : [Math.max(own[0], clip[0]), Math.max(own[1], clip[1]), Math.min(own[2], clip[2]), Math.min(own[3], clip[3])],
  };
}

const apply = (m: Affine, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

function walk(node: MathJaxNode, s: Scope, w: Walk, tex: string): void {
  const kind = adaptor.kind(node);
  if (kind === '#text' || kind === '#comment') return;
  const id = attr(node, 'id');
  const ids = id === null ? s.ids : [...s.ids, id];
  if (id !== null && !w.terms.includes(id)) w.terms.push(id);
  const fill = attr(node, 'fill');
  const color = isColor(fill) ? fill : s.color;
  let matrix = compose(s.m, parseTransform(attr(node, 'transform')));
  let clip = s.clip;
  switch (kind) {
    case 'g':
    case 'a':
      break;
    case 'svg': {
      // A nested viewport: stretched delimiters and braces are built from glyph pieces clipped to these.
      const v = viewport(node, matrix, clip);
      matrix = v.m;
      clip = v.clip;
      break;
    }
    case 'path': {
      const d = attr(node, 'd');
      if (d !== null) addGlyph(w, attr(node, 'data-c') ?? d, d, parsePath(d), matrix, ids, color, clip);
      return;
    }
    case 'rect': {
      const x = num(node, 'x');
      const y = num(node, 'y');
      const width = num(node, 'width');
      const height = num(node, 'height');
      if (width <= 0 || height <= 0) return;
      const d = `M${x} ${y}H${x + width}V${y + height}H${x}Z`;
      addGlyph(w, 'rect', `rect ${width} ${height}`, parsePath(d), matrix, ids, color, clip);
      return;
    }
    case 'title':
    case 'desc':
    case 'defs':
      return;
    case 'text':
      // MathJax adds empty <text data-id-align> anchors around \cssId boxes; only text with content is a problem.
      if (adaptor.textContent(node) === '') return;
      throw mathError(
        'OMNI_MATH_UNSUPPORTED',
        `"${tex}" has text MathJax could not draw as glyph outlines: "${adaptor.textContent(node)}".`,
        { details: { tex, text: adaptor.textContent(node) } },
      );
    default:
      throw mathError('OMNI_MATH_UNSUPPORTED', `"${tex}" draws a <${kind}> element, which Omni does not convert.`, {
        details: { tex, element: kind },
      });
  }
  for (const child of adaptor.childNodes(node)) walk(child as MathJaxNode, { m: matrix, ids, color, clip }, w, tex);
}

/** Lay out TeX without the cache. */
export function layoutTexUncached(tex: string, display = true): TexLayout {
  const svg = texToSvg(expandTerms(tex), display);
  const view = (attr(svg, 'viewBox') ?? '0 0 0 0').split(/[\s,]+/).map(Number);
  const [x = 0, y = 0, width = 0, height = 0] = view;
  const w: Walk = { glyphs: [], terms: [] };
  const top: Scope = { m: IDENTITY_AFFINE, ids: [], color: null, clip: null };
  for (const child of adaptor.childNodes(svg)) walk(child as MathJaxNode, top, w, tex);
  return { tex, display, box: { x, y, width, height }, glyphs: w.glyphs, terms: w.terms };
}

const CACHE_LIMIT = 512;
const cache = new Map<string, TexLayout>();

/** The glyph layout of a TeX expression (display style unless `display` is false), cached per thread. */
export function layoutTex(tex: string, display = true): TexLayout {
  const key = `${display ? 'D' : 'T'}${tex}`;
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const made = layoutTexUncached(tex, display);
  cache.set(key, made);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  return made;
}
