/**
 * FrameState: the flat, fully resolved draw list that evaluate(ir, t) returns.
 * A renderer paints it in array order without evaluating anything again.
 * All geometry is in the node's local space; `matrix` is the node's world
 * matrix (local space to canvas pixels).
 */
import type { Color } from './color.ts';
import type { Json } from './json.ts';
import type { Mat2D } from './matrix.ts';

export type Vec2 = [number, number];

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity'
  | 'plus';

export type GradientStop = { offset: number; color: Color };
export type Spread = 'pad' | 'repeat' | 'mirror';

/** A resolved paint. Gradient coordinates are in the node's local space. */
export type Paint =
  | { type: 'solid'; color: Color }
  | { type: 'linear'; from: Vec2; to: Vec2; stops: GradientStop[]; spread: Spread }
  | { type: 'radial'; center: Vec2; radius: number; stops: GradientStop[]; spread: Spread }
  | { type: 'conic'; center: Vec2; angle: number; stops: GradientStop[] };

export type StrokeCap = 'butt' | 'round' | 'square';
export type StrokeJoin = 'miter' | 'round' | 'bevel';

export type Stroke = {
  paint: Paint;
  width: number;
  cap: StrokeCap;
  join: StrokeJoin;
  miterLimit: number;
  /** Dash intervals (on, off, ...), or null for a solid line. */
  dash: number[] | null;
  dashOffset: number;
  /** Trim as fractions of the path length, or null when the whole path is stroked. */
  trim: { start: number; end: number; offset: number } | null;
};

/** Corner radii [top-left, top-right, bottom-right, bottom-left], already clamped to fit. */
export type Radii = [number, number, number, number];

/** A local-space rectangle: x, y is the top-left corner. */
export type Rect = { x: number; y: number; width: number; height: number };

export type ClipShape =
  | ({ shape: 'rect'; radii: Radii } & Rect)
  | ({ shape: 'ellipse' } & Rect)
  | { shape: 'path'; d: string; fillRule: FillRule };

/** A clip in the clipping node's local space; `matrix` is that node's world matrix. */
export type Clip = ClipShape & { matrix: Mat2D };

export type FillRule = 'nonzero' | 'evenodd';
export type Sampling = 'nearest' | 'linear' | 'cubic';

/**
 * Opens a scope: save, clip if `clip` is set, and composite everything up to
 * the matching `end` as one layer with `opacity` and `blend` when either is
 * not the identity (opacity 1, blend "normal").
 */
/**
 * A scope effect (masks, transitions, shader effects, adjustment layers). The
 * renderer draws the scope's content into layer images and hands them to the
 * scope drawer registered for `kind`, which composites the result.
 */
export type ScopeFx = {
  kind: string;
  data: Json;
  /** True when each direct child scope of the begin..end range is its own input (masks and transitions); false when the whole range is one input. */
  split: boolean;
};

export type BeginOp = {
  op: 'begin';
  id: string;
  opacity: number;
  blend: BlendMode;
  clip: Clip | null;
  /** Set only for scopes of node types that define `scope`; absent for plain groups. */
  fx?: ScopeFx;
};
export type EndOp = { op: 'end'; id: string };

type LeafBase = {
  id: string;
  matrix: Mat2D;
  /** Applies to fill and stroke together, as one layer. */
  opacity: number;
  blend: BlendMode;
};

export type RectOp = LeafBase & { op: 'rect'; rect: Rect; radii: Radii; fill: Paint | null; stroke: Stroke | null };
export type EllipseOp = LeafBase & { op: 'ellipse'; rect: Rect; fill: Paint | null; stroke: Stroke | null };
export type PathOp = LeafBase & {
  op: 'path';
  d: string;
  fillRule: FillRule;
  fill: Paint | null;
  stroke: Stroke | null;
};
export type ImageOp = LeafBase & {
  op: 'image';
  asset: string;
  src: string;
  /** Destination in local space. */
  dst: Rect;
  /** Source rectangle in image pixels, or null for the whole image. */
  srcRect: Rect | null;
  sampling: Sampling;
};
/** A draw op from a node type that a package registers. `kind` names the op for its renderer. */
export type CustomOp = LeafBase & { op: 'custom'; kind: string; data: Json };

export type LeafOp = RectOp | EllipseOp | PathOp | ImageOp | CustomOp;
export type DrawOp = BeginOp | EndOp | LeafOp;

export type FrameState = {
  /** Composition time in seconds. */
  t: number;
  /** t * fps. An integer when evaluated by frame index. */
  frame: number;
  width: number;
  height: number;
  /** Ops in painter's order. begin and end ops are balanced. */
  ops: DrawOp[];
};
