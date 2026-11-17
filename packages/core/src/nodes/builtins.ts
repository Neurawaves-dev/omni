import { OmniError } from '../errors.ts';
import type {
  BlendMode,
  FillRule,
  Paint,
  Radii,
  Rect,
  Sampling,
  Stroke,
  StrokeCap,
  StrokeJoin,
} from '../frame-state.ts';
import {
  BOOL,
  clampRadii,
  enumOf,
  NON_NEGATIVE,
  NUMBER,
  PAINT,
  PATH_DATA,
  type PropDef,
  STRING,
  UNIT,
} from '../props/kinds.ts';
import type { EmitContext, NodeTypeDef } from '../registry.ts';
import { themedProps } from '../theme-props.ts';

export const BLEND_MODES: readonly BlendMode[] = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
  'plus',
];

/** Props every node type has. */
export const COMMON_PROPS: Readonly<Record<string, PropDef>> = Object.freeze({
  x: { type: NUMBER, default: 0, doc: 'Position of the local origin in the parent, in pixels.' },
  y: { type: NUMBER, default: 0 },
  rotation: { type: NUMBER, default: 0, doc: 'Degrees, clockwise on screen.' },
  scale: { type: NUMBER, default: 1, doc: 'Uniform scale, multiplied with scaleX and scaleY.' },
  scaleX: { type: NUMBER, default: 1 },
  scaleY: { type: NUMBER, default: 1 },
  skewX: { type: NUMBER, default: 0, doc: 'Degrees.' },
  skewY: { type: NUMBER, default: 0 },
  originX: { type: NUMBER, default: 0, doc: 'Pivot for rotation, skew and scale, in local pixels.' },
  originY: { type: NUMBER, default: 0 },
  opacity: { type: UNIT, default: 1, doc: 'Applies to the node and its children as one layer.' },
  visible: { type: BOOL, default: true },
  zIndex: { type: NUMBER, default: 0, doc: 'Draw order among siblings; ties keep the children order.' },
  blend: { type: enumOf(...BLEND_MODES), default: 'normal' },
});

const STROKE_PROPS: Record<string, PropDef> = {
  stroke: { type: PAINT, default: null, doc: 'Stroke paint, or null for no stroke.' },
  strokeWidth: { type: NON_NEGATIVE, default: 1 },
  strokeCap: { type: enumOf('butt', 'round', 'square'), default: 'butt' },
  strokeJoin: { type: enumOf('miter', 'round', 'bevel'), default: 'miter' },
  strokeMiter: { type: NON_NEGATIVE, default: 4 },
  dash: { type: { kind: 'numbers' }, default: [], doc: 'Dash intervals in pixels; [] for a solid line.' },
  dashOffset: { type: NUMBER, default: 0 },
  trimStart: { type: UNIT, default: 0, doc: 'Start of the stroked part, as a fraction of the path length.' },
  trimEnd: { type: UNIT, default: 1 },
  trimOffset: { type: NUMBER, default: 0, doc: 'Shifts the trimmed part along the path, as a fraction.' },
};

const SIZE_PROPS: Record<string, PropDef> = {
  width: { type: NON_NEGATIVE, default: 100 },
  height: { type: NON_NEGATIVE, default: 100 },
};

/**
 * What an active theme sets on a stroked shape: width, caps, joins and dashes
 * (the shape tokens). A node's own value wins.
 */
const SHAPE_THEME = {
  strokeWidth: 'shape.stroke.regular',
  strokeCap: 'shape.cap',
  strokeJoin: 'shape.join',
  dash: 'shape.dash',
} as const;

/** The stroke of a shape from its stroke props, or null when it draws no stroke. */
export function strokeOf(props: Readonly<Record<string, unknown>>): Stroke | null {
  const paint = props.stroke as Paint | null;
  const width = props.strokeWidth as number;
  if (paint === null || width <= 0) return null;
  const raw = (props.dash as number[]).map((v) => Math.max(0, v));
  const total = raw.reduce((sum, v) => sum + v, 0);
  const dash = raw.length === 0 || total <= 0 ? null : raw.length % 2 === 1 ? [...raw, ...raw] : raw;
  const start = props.trimStart as number;
  const end = props.trimEnd as number;
  const offset = props.trimOffset as number;
  return {
    paint,
    width,
    cap: props.strokeCap as StrokeCap,
    join: props.strokeJoin as StrokeJoin,
    miterLimit: props.strokeMiter as number,
    dash,
    dashOffset: props.dashOffset as number,
    trim: start === 0 && end === 1 && offset === 0 ? null : { start, end, offset },
  };
}

const centered = (width: number, height: number): Rect => ({ x: -width / 2, y: -height / 2, width, height });

function base(ctx: EmitContext): { id: string; matrix: EmitContext['matrix']; opacity: number; blend: BlendMode } {
  return { id: ctx.id, matrix: ctx.matrix, opacity: ctx.opacity, blend: ctx.blend };
}

const group: NodeTypeDef = {
  type: 'group',
  doc: 'A container. Draws nothing itself; can clip its children.',
  props: {
    clip: { type: { kind: 'clip' }, default: null, doc: 'Clip shape in local pixels, or null.' },
  },
};

const rect: NodeTypeDef = {
  type: 'rect',
  doc: 'A rectangle centered on its local origin.',
  themeDefaults: themedProps({ ...SHAPE_THEME, radius: 'shape.radius.default' }),
  props: {
    ...SIZE_PROPS,
    radius: { type: { kind: 'radius' }, default: 0, doc: 'Corner radius, or [tl, tr, br, bl].' },
    fill: { type: PAINT, default: null, doc: 'Fill paint, or null for no fill.' },
    ...STROKE_PROPS,
  },
  emit: (ctx) => {
    const p = ctx.props;
    const width = p.width as number;
    const height = p.height as number;
    const fill = p.fill as Paint | null;
    const stroke = strokeOf(p);
    if ((fill === null && stroke === null) || (width === 0 && height === 0)) return null;
    const radii: Radii = clampRadii(p.radius as Radii, width, height);
    return { op: 'rect', ...base(ctx), rect: centered(width, height), radii, fill, stroke };
  },
};

const ellipse: NodeTypeDef = {
  type: 'ellipse',
  doc: 'An ellipse inside a width x height box centered on its local origin.',
  themeDefaults: themedProps(SHAPE_THEME),
  props: {
    ...SIZE_PROPS,
    fill: { type: PAINT, default: null },
    ...STROKE_PROPS,
  },
  emit: (ctx) => {
    const p = ctx.props;
    const fill = p.fill as Paint | null;
    const stroke = strokeOf(p);
    if (fill === null && stroke === null) return null;
    return { op: 'ellipse', ...base(ctx), rect: centered(p.width as number, p.height as number), fill, stroke };
  },
};

const path: NodeTypeDef = {
  type: 'path',
  doc: 'An SVG path drawn in its own coordinates.',
  themeDefaults: themedProps(SHAPE_THEME),
  props: {
    d: {
      type: PATH_DATA,
      default: '',
      doc: 'SVG path data. Keyframes between two paths morph when @omni/vector is loaded.',
    },
    fillRule: { type: enumOf('nonzero', 'evenodd'), default: 'nonzero' },
    fill: { type: PAINT, default: null },
    ...STROKE_PROPS,
  },
  emit: (ctx) => {
    const p = ctx.props;
    const fill = p.fill as Paint | null;
    const stroke = strokeOf(p);
    const d = p.d as string;
    if ((fill === null && stroke === null) || d.trim() === '') return null;
    return { op: 'path', ...base(ctx), d, fillRule: p.fillRule as FillRule, fill, stroke };
  },
};

/** Destination and source rectangles for an image fit, in local and image pixels. */
export function fitImage(
  fit: 'fill' | 'contain' | 'cover' | 'none',
  box: { width: number; height: number },
  image: { width: number; height: number } | undefined,
): { dst: Rect; srcRect: Rect | null } {
  const { width: w, height: h } = box;
  if (fit === 'fill' || image === undefined) return { dst: centered(w, h), srcRect: null };
  const { width: iw, height: ih } = image;
  if (fit === 'contain') {
    const s = Math.min(w / iw, h / ih);
    return { dst: centered(iw * s, ih * s), srcRect: null };
  }
  if (fit === 'cover') {
    const s = Math.max(w / iw, h / ih);
    const sw = w / s;
    const sh = h / s;
    return { dst: centered(w, h), srcRect: { x: (iw - sw) / 2, y: (ih - sh) / 2, width: sw, height: sh } };
  }
  const sw = Math.min(iw, w);
  const sh = Math.min(ih, h);
  return { dst: centered(sw, sh), srcRect: { x: (iw - sw) / 2, y: (ih - sh) / 2, width: sw, height: sh } };
}

const image: NodeTypeDef = {
  type: 'image',
  doc: 'An image asset in a width x height box centered on its local origin.',
  props: {
    asset: { type: STRING, default: '', doc: 'An id in composition.assets.' },
    width: { type: NON_NEGATIVE, default: null, nullable: true, doc: 'Box width; null uses the asset width.' },
    height: { type: NON_NEGATIVE, default: null, nullable: true },
    fit: { type: enumOf('fill', 'contain', 'cover', 'none'), default: 'fill' },
    sampling: { type: enumOf('nearest', 'linear', 'cubic'), default: 'linear' },
  },
  emit: (ctx) => {
    const p = ctx.props;
    const id = p.asset as string;
    const asset = ctx.asset(id);
    const known = asset.width !== undefined && asset.height !== undefined && asset.width > 0 && asset.height > 0;
    const intrinsic = known ? { width: asset.width as number, height: asset.height as number } : undefined;
    const width = (p.width as number | null) ?? intrinsic?.width;
    const height = (p.height as number | null) ?? intrinsic?.height;
    const fit = p.fit as 'fill' | 'contain' | 'cover' | 'none';
    if (width === undefined || height === undefined || (fit !== 'fill' && intrinsic === undefined)) {
      throw new OmniError(
        'OMNI_CORE_ASSET_SIZE',
        `Image "${ctx.id}" needs a size for fit "${fit}", and asset "${id}" has none.`,
        {
          path: `nodes.${ctx.id}`,
        },
      );
    }
    if (width === 0 || height === 0) return null;
    const { dst, srcRect } = fitImage(fit, { width, height }, intrinsic);
    return { op: 'image', ...base(ctx), asset: id, src: asset.src, dst, srcRect, sampling: p.sampling as Sampling };
  },
};

/** The built-in node types. */
export const BUILTIN_NODE_TYPES: readonly NodeTypeDef[] = [group, rect, ellipse, path, image];
