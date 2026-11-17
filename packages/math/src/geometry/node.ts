/**
 * The `geometry` node: a construction graph drawn in the node's local
 * pixels. `elements` lists the construction, `values` holds the numbers its
 * expressions read (both blend structurally when animated), and `build`
 * draws the elements one step after another, so a figure builds itself.
 */
import {
  type EmitContext,
  type LeafOp,
  multiply,
  NON_NEGATIVE,
  NUMBER,
  normalizePaint,
  PAINT,
  type Paint,
  type PropDef,
  type Stroke,
  themedProps,
} from '@omni/core';
import { mathError } from '../errors.ts';
import { compileExpr, type Scope } from '../expr.ts';
import { BLENDED_JSON } from '../json-lerp.ts';
import { layoutTex } from '../tex/layout.ts';
import { piecesToOps } from '../tex/node.ts';
import { staticPieces } from '../tex/pieces.ts';
import { construct, type Element, type Evaluated, type Num, type Vec } from './construct.ts';
import { DEFAULT, drawConstruction, type Mark, type Style } from './draw.ts';
import { type Box, type Obstacles, type Placed, placeLabels } from './labels.ts';

export const GEOMETRY_PROPS: Record<string, PropDef> = {
  elements: {
    type: BLENDED_JSON,
    default: [],
    doc: 'The construction: a list of elements ({ id, kind, ... }), each built from earlier ones. See math.md.',
  },
  values: {
    type: BLENDED_JSON,
    default: {},
    doc: 'Named numbers that element expressions read, for example { "ax": 300 }. Tweens blend every number.',
  },
  build: {
    type: NUMBER,
    default: null,
    nullable: true,
    doc: 'Draw elements step by step: element k draws while build goes from k to k + 1. Null draws everything.',
  },
  extent: {
    type: { kind: 'numbers' },
    default: [0, 0, 1920, 1080],
    doc: '[x0, y0, x1, y1] in local pixels: lines are cut to it and labels stay inside it.',
  },
  stroke: { type: PAINT, default: '#000000', doc: 'Default stroke paint.' },
  strokeWidth: { type: NON_NEGATIVE, default: 3 },
  fill: { type: PAINT, default: null, doc: 'Default fill of polygons and angle wedges.' },
  pointRadius: { type: NON_NEGATIVE, default: 6 },
  pointFill: { type: PAINT, default: null, doc: 'Point paint; null uses the stroke paint.' },
  angleRadius: { type: NON_NEGATIVE, default: 36 },
  labelSize: { type: NON_NEGATIVE, default: 32, doc: 'Label font size in pixels per em.' },
  labelFill: { type: PAINT, default: '#000000' },
  labelGap: { type: NON_NEGATIVE, default: 8, doc: 'Space between a label and what it names.' },
};

export type GeometryLabel = {
  /** The element the label names. */
  id: string;
  tex: string;
  center: Vec;
  box: Box;
  score: number;
  choice: number;
  style: Style;
  progress: number;
  /** The candidate centers, most preferred first; `choice` indexes them. */
  candidates: Vec[];
};

export type GeometryState = {
  elements: Evaluated[];
  marks: Mark[];
  labels: GeometryLabel[];
  /** What labels avoid: the drawn lines and points. */
  obstacles: Obstacles;
  extent: Box;
};

const clamp01 = (v: number): number => Math.min(Math.max(v, 0), 1);

function scopeOf(values: unknown, id: string): Scope {
  if (values === null || typeof values !== 'object' || Array.isArray(values)) {
    throw mathError('OMNI_MATH_BAD_CONSTRUCTION', `Node "${id}": values must be an object of numbers.`, {
      path: `nodes.${id}.props.values`,
    });
  }
  for (const [k, v] of Object.entries(values)) {
    if (typeof v !== 'number' || !Number.isFinite(v) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) {
      throw mathError('OMNI_MATH_BAD_CONSTRUCTION', `Node "${id}": value "${k}" must be a finite number.`, {
        path: `nodes.${id}.props.values.${k}`,
      });
    }
  }
  return values as Scope;
}

/** An element color: a color string, null for none, or DEFAULT for the node's paint. */
const colorOr = (v: unknown): string | null => (typeof v === 'string' ? v : v === null ? null : DEFAULT);

/** Evaluate a geometry node's props: elements, marks and placed labels. */
export function geometryState(props: Readonly<Record<string, unknown>>, id = 'geometry'): GeometryState {
  const elements = props.elements as Element[];
  if (!Array.isArray(elements)) {
    throw mathError('OMNI_MATH_BAD_CONSTRUCTION', `Node "${id}": elements must be a list.`, {
      path: `nodes.${id}.props.elements`,
    });
  }
  const values = scopeOf(props.values, id);
  const names = Object.keys(values).sort();
  const num = (v: Num | undefined, fallback: number): number =>
    v === undefined ? fallback : typeof v === 'number' ? v : compileExpr(v, names)(values);
  const evaluated = construct(elements, values);
  const build = props.build as number | null;
  const [x0 = 0, y0 = 0, x1 = 1920, y1 = 1080] = props.extent as number[];
  const extent: Box = { x0, y0, x1, y1 };
  let step = 0;
  const items = [];
  const points: Vec[] = [];
  for (const [index, e] of evaluated.entries()) {
    if (e.element.hidden === true) continue;
    const own = e.element.step ?? step;
    step = Math.max(step, own) + 1;
    if (e.shape === null) continue;
    if (e.shape.kind === 'point') points.push(e.shape.p);
    const el = e.element;
    const drawn = el.draw === undefined ? 1 : clamp01(num(el.draw, 1));
    const progress = Math.min(build === null ? 1 : clamp01(build - own), drawn);
    const style: Style = {
      stroke: colorOr(el.stroke),
      fill: colorOr(el.fill),
      width: num(el.width, props.strokeWidth as number),
      dash: Array.isArray(el.dash) && el.dash.length > 0 ? el.dash : null,
      pointRadius: num(el.kind === 'point' ? el.radius : undefined, props.pointRadius as number),
      angleRadius: num(el.kind === 'angle' ? el.radius : undefined, props.angleRadius as number),
      labelColor: colorOr(el.labelColor),
      labelSize: num(el.labelSize, props.labelSize as number),
      opacity: clamp01(num(el.opacity, 1)),
    };
    items.push({ e, index, style, progress });
  }
  const centroid: Vec =
    points.length === 0
      ? [(x0 + x1) / 2, (y0 + y1) / 2]
      : [points.reduce((s, p) => s + p[0], 0) / points.length, points.reduce((s, p) => s + p[1], 0) / points.length];
  const gap = props.labelGap as number;
  const drawn = drawConstruction(items, extent, centroid, gap);
  const sized = drawn.labels.map((l) => {
    const layout = layoutTex(l.tex, false);
    const s = l.style.labelSize / 1000;
    const width = layout.box.width * s;
    const height = layout.box.height * s;
    return { item: l, width, height, candidates: l.candidates(width, height) };
  });
  const placed: Placed[] = placeLabels(sized, drawn.obstacles, extent);
  const labels = sized.map(({ item, candidates }, i) => {
    const p = placed[i] as Placed;
    return {
      id: (evaluated[item.index] as Evaluated).element.id,
      tex: item.tex,
      center: p.center,
      box: p.box,
      score: p.score,
      choice: p.choice,
      style: item.style,
      progress: item.progress,
      candidates,
    };
  });
  return { elements: evaluated, marks: drawn.marks, labels, obstacles: drawn.obstacles, extent };
}

const translate = (m: EmitContext['matrix'], p: Vec): EmitContext['matrix'] => multiply(m, [1, 0, 0, 1, p[0], p[1]]);

function paintOf(value: string | null, fallback: Paint | null, path: string): Paint | null {
  if (value === null) return null;
  if (value === DEFAULT) return fallback;
  return normalizePaint(value, path);
}

export const geometryNode = {
  type: 'geometry',
  themeDefaults: themedProps({ stroke: 'color.ink', strokeWidth: 'shape.stroke.regular', labelFill: 'color.ink' }),
  doc: 'A geometry construction (points, lines, segments, rays, circles, arcs, polygons, angles, intersections, perpendiculars, parallels, midpoints, tangents) with labels kept clear of other marks.',
  props: GEOMETRY_PROPS,
  emit: (ctx: EmitContext): LeafOp[] | null => {
    const p = ctx.props;
    const state = geometryState(p, ctx.id);
    const path = `nodes.${ctx.id}.props.elements`;
    const strokePaint = p.stroke as Paint | null;
    const fills: LeafOp[] = [];
    const strokes: LeafOp[] = [];
    const dots: LeafOp[] = [];
    for (const mark of state.marks) {
      if (mark.progress <= 0) continue;
      const st = mark.style;
      const opacity = ctx.opacity * st.opacity;
      if (mark.type === 'fill') {
        const fill = paintOf(st.fill, p.fill as Paint | null, path);
        if (fill === null) continue;
        fills.push({
          op: 'path',
          id: ctx.id,
          matrix: ctx.matrix,
          opacity: opacity * mark.progress,
          blend: ctx.blend,
          d: mark.d,
          fillRule: 'nonzero',
          fill,
          stroke: null,
        });
      } else if (mark.type === 'stroke') {
        const paint = paintOf(st.stroke, strokePaint, path);
        if (paint === null || st.width <= 0) continue;
        const stroke: Stroke = {
          paint,
          width: st.width,
          cap: 'round',
          join: 'round',
          miterLimit: 4,
          dash: st.dash,
          dashOffset: 0,
          trim: mark.progress < 1 ? { start: 0, end: mark.progress, offset: 0 } : null,
        };
        strokes.push({
          op: 'path',
          id: ctx.id,
          matrix: ctx.matrix,
          opacity,
          blend: ctx.blend,
          d: mark.d,
          fillRule: 'nonzero',
          fill: null,
          stroke,
        });
      } else {
        const fill = paintOf(st.stroke, (p.pointFill as Paint | null) ?? strokePaint, path);
        const r = mark.r * mark.progress;
        if (fill === null || r <= 0) continue;
        dots.push({
          op: 'ellipse',
          id: ctx.id,
          matrix: translate(ctx.matrix, mark.c),
          opacity,
          blend: ctx.blend,
          rect: { x: -r, y: -r, width: 2 * r, height: 2 * r },
          fill,
          stroke: null,
        });
      }
    }
    const texts: LeafOp[] = [];
    state.labels.forEach((label, i) => {
      if (label.progress <= 0) return;
      const pieces = staticPieces(
        layoutTex(label.tex, false),
        { size: label.style.labelSize, anchorX: 0.5, anchorY: 0.5 },
        {},
      );
      const fill = paintOf(label.style.labelColor, p.labelFill as Paint | null, `${path}[${i}].labelColor`);
      const at = {
        id: ctx.id,
        matrix: translate(ctx.matrix, label.center),
        opacity: ctx.opacity * label.style.opacity * label.progress,
        blend: ctx.blend,
      };
      texts.push(...piecesToOps(at, pieces, fill, null, 'nonzero', path));
    });
    const ops = [...fills, ...strokes, ...dots, ...texts];
    return ops.length === 0 ? null : ops;
  },
};
