/**
 * The `tex` node: a TeX expression drawn as glyph outlines, centered on its
 * origin like text. Its `tex` prop is TeX source, and keyframes or tweens
 * between two expressions morph term by term (morphTex): while a segment is
 * running, the evaluated `tex` value is an encoded morph state that the
 * node's emit decodes, and at the segment ends it is exactly the source.
 */
import {
  BOOL,
  BUILTIN_NODE_TYPES,
  type EmitContext,
  enumOf,
  type FillRule,
  interpolateValue,
  NON_NEGATIVE,
  NUMBER,
  normalizePaint,
  PAINT,
  type Paint,
  type PathOp,
  type PropDef,
  type PropKind,
  strokeOf,
  themedProps,
} from '@omni/core';
import { layoutTex } from './layout.ts';
import { morphPlan, planTexMorph, type TexMorph, type Unmatched } from './morph.ts';
import { staticPieces, type TexPiece } from './pieces.ts';

const MORPH = '\u0000morph\u0000';

/** Encode a morph state between two TeX values (what the TEX kind's interpolator returns mid-segment). */
export function encodeMorph(a: string, b: string, u: number): string {
  return `${MORPH}${u}\u0000${a.length}\u0000${a}${b}`;
}

/** Decode a morph state, or null for plain TeX. */
export function decodeMorph(value: string): { from: string; to: string; progress: number } | null {
  if (!value.startsWith(MORPH)) return null;
  const rest = value.slice(MORPH.length);
  const i = rest.indexOf('\u0000');
  const j = rest.indexOf('\u0000', i + 1);
  const progress = Number(rest.slice(0, i));
  const length = Number(rest.slice(i + 1, j));
  const body = rest.slice(j + 1);
  return { from: body.slice(0, length), to: body.slice(length), progress };
}

/** TeX source: a string whose keyframes and tweens morph term by term. */
export const TEX_SOURCE: PropKind = {
  kind: 'string',
  interpolate: (a, b, u) => {
    if (!(u > 0)) return a;
    if (u >= 1 || a === b) return b;
    return encodeMorph(a, b, u);
  },
};

const TRIM = new Set(['dash', 'dashOffset', 'trimStart', 'trimEnd', 'trimOffset']);
const pathType = BUILTIN_NODE_TYPES.find((t) => t.type === 'path');
/** The stroke props of core's path type: stroke, strokeWidth, caps, joins, dashes and trims. */
export const STROKE_PROPS: Record<string, PropDef> = Object.fromEntries(
  Object.entries(pathType?.props ?? {}).filter(([name]) => name.startsWith('stroke') || TRIM.has(name)),
);

export const TEX_PROPS: Record<string, PropDef> = {
  tex: {
    type: TEX_SOURCE,
    default: '',
    doc: 'TeX source. Name terms with {{id: ...}} or \\cssId{id}{...}; keyframes between two expressions morph term by term.',
  },
  display: { type: BOOL, default: true, doc: 'Display style (true) or inline text style.' },
  size: { type: NON_NEGATIVE, default: 48, doc: 'Font size in pixels per em.' },
  anchorX: { type: NUMBER, default: 0.5, doc: 'The point of the box on the origin: 0 left, 0.5 center, 1 right.' },
  anchorY: { type: NUMBER, default: 0.5, doc: '0 top, 0.5 center, 1 bottom.' },
  fill: { type: PAINT, default: '#000000', doc: 'Glyph paint for glyphs without a term color or \\color.' },
  fillRule: { type: enumOf('nonzero', 'evenodd'), default: 'nonzero' },
  colors: { type: { kind: 'json' }, default: {}, doc: 'Term colors: { "lhs": "#f97316" } colors term lhs.' },
  unmatched: {
    type: enumOf('fade', 'scale'),
    default: 'fade',
    doc: 'In a morph, what glyphs without a partner do: fade out and in, or shrink and grow about their center.',
  },
  matches: {
    type: { kind: 'json' },
    default: {},
    doc: 'Term renames for morphs: { "a": "b" } matches term a of the earlier expression with term b of the later one.',
  },
  ...STROKE_PROPS,
};

const MORPH_LIMIT = 64;
const morphs = new Map<string, TexMorph>();

function cachedMorph(
  from: string,
  to: string,
  display: boolean,
  placement: { size: number; anchorX: number; anchorY: number },
  unmatched: Unmatched,
  colors: Record<string, string>,
  matches: Record<string, string>,
): TexMorph {
  const key = JSON.stringify([from, to, display, placement, unmatched, colors, matches]);
  const hit = morphs.get(key);
  if (hit !== undefined) {
    morphs.delete(key);
    morphs.set(key, hit);
    return hit;
  }
  const plan = planTexMorph(layoutTex(from, display), layoutTex(to, display), matches);
  const made = morphPlan(plan, { ...placement, unmatched, colors });
  morphs.set(key, made);
  if (morphs.size > MORPH_LIMIT) morphs.delete(morphs.keys().next().value as string);
  return made;
}

const PAINT_DEF: PropDef = { type: PAINT, default: null };

function pieceFill(piece: TexPiece, fill: Paint | null, path: string): Paint | null {
  const a = piece.from === null ? fill : normalizePaint(piece.from, path);
  if (piece.mix === 0 || piece.from === piece.to) return a;
  const b = piece.to === null ? fill : normalizePaint(piece.to, path);
  return interpolateValue(PAINT_DEF, a, b, piece.mix) as Paint | null;
}

/** The pieces a tex node draws at its current props. */
export function texPieces(props: Readonly<Record<string, unknown>>): TexPiece[] {
  const value = props.tex as string;
  if (value.trim() === '') return [];
  const display = props.display as boolean;
  const placement = {
    size: props.size as number,
    anchorX: props.anchorX as number,
    anchorY: props.anchorY as number,
  };
  const colors = (props.colors ?? {}) as Record<string, string>;
  const state = decodeMorph(value);
  if (state === null) return staticPieces(layoutTex(value, display), placement, colors);
  const m = cachedMorph(
    state.from,
    state.to,
    display,
    placement,
    props.unmatched as Unmatched,
    colors,
    (props.matches ?? {}) as Record<string, string>,
  );
  return m(state.progress);
}

/** Path ops for the glyph pieces of a TeX-drawing node (tex, and labels of geometry and plots). */
export function piecesToOps(
  ctx: Pick<EmitContext, 'id' | 'matrix' | 'opacity' | 'blend'>,
  pieces: readonly TexPiece[],
  fill: Paint | null,
  stroke: PathOp['stroke'],
  fillRule: FillRule,
  path: string,
): PathOp[] {
  const ops: PathOp[] = [];
  for (const piece of pieces) {
    const f = pieceFill(piece, fill, path);
    if ((f === null && stroke === null) || piece.d === '') continue;
    ops.push({
      op: 'path',
      id: ctx.id,
      matrix: ctx.matrix,
      opacity: ctx.opacity * piece.opacity,
      blend: ctx.blend,
      d: piece.d,
      fillRule,
      fill: f,
      stroke,
    });
  }
  return ops;
}

export const texNode = {
  type: 'tex',
  themeDefaults: themedProps({ fill: 'color.ink' }),
  doc: 'A TeX expression (MathJax) drawn as glyph outlines, centered on its origin. Terms named with {{id: ...}} morph by id when `tex` animates between expressions.',
  props: TEX_PROPS,
  emit: (ctx: EmitContext): PathOp[] | null => {
    const p = ctx.props;
    const fill = p.fill as Paint | null;
    const stroke = strokeOf(p);
    if (fill === null && stroke === null && Object.keys((p.colors ?? {}) as object).length === 0) return null;
    const ops = piecesToOps(ctx, texPieces(p), fill, stroke, p.fillRule as FillRule, `nodes.${ctx.id}.props.colors`);
    return ops.length === 0 ? null : ops;
  },
};
