/**
 * Container node types: row, column, stack and grid. Yoga places their
 * children (stack and grid as described below); their own position comes
 * from relations, raw x and y, or the container they sit in. Every container
 * is centered on its local origin, like rect, and can draw a background
 * (fill, stroke, radius) of its laid-out box. Their props animate.
 */
import {
  type Animatable,
  BOOL,
  type CommonProps,
  clampRadii,
  type EmitContext,
  enumOf,
  type LeafOp,
  NON_NEGATIVE,
  type NodeInput,
  type NodeSpec,
  type NodeTypeDef,
  node,
  PAINT,
  type Paint,
  type PaintInput,
  type PropDef,
  type Radii,
} from '@omni/core';

export const CONTAINER_TYPES = ['row', 'column', 'stack', 'grid'] as const;
export type ContainerType = (typeof CONTAINER_TYPES)[number];

export const isContainerType = (type: string): type is ContainerType =>
  (CONTAINER_TYPES as readonly string[]).includes(type);

const size = (doc: string): PropDef => ({ type: NON_NEGATIVE, default: null, nullable: true, doc });
const RADII: PropDef['type'] = { kind: 'radius' };
const ITEM = enumOf('start', 'center', 'end', 'stretch');

const COMMON: Record<string, PropDef> = {
  gap: { type: NON_NEGATIVE, default: 0, doc: 'Space between children, in pixels.' },
  padding: { type: RADII, default: 0, doc: 'Space inside the edges: a number, or [top, right, bottom, left].' },
  width: size('Box width; null sizes to the content. Layout sets it to the laid-out width when you leave it out.'),
  height: size('Box height; null sizes to the content.'),
  minWidth: size('Smallest width.'),
  maxWidth: size('Largest width.'),
  minHeight: size('Smallest height.'),
  maxHeight: size('Largest height.'),
  direction: { type: enumOf('ltr', 'rtl'), default: 'ltr', doc: 'rtl lays rows out from the right.' },
  fill: { type: PAINT, default: null, doc: 'Background paint of the box, or null.' },
  stroke: { type: PAINT, default: null, doc: 'Outline paint of the box, or null.' },
  strokeWidth: { type: NON_NEGATIVE, default: 1 },
  radius: { type: RADII, default: 0, doc: 'Corner radius of the background, or [tl, tr, br, bl].' },
};

const FLEX: Record<string, PropDef> = {
  align: {
    type: ITEM,
    default: 'stretch',
    doc: 'Cross-axis placement of children (CSS align-items): start, center, end, stretch.',
  },
  justify: {
    type: enumOf('start', 'center', 'end', 'between', 'around', 'evenly'),
    default: 'start',
    doc: 'Main-axis distribution (CSS justify-content).',
  },
  wrap: { type: BOOL, default: false, doc: 'Wrap children onto more lines when they do not fit.' },
};

const CELL: Record<string, PropDef> = {
  align: { type: ITEM, default: 'stretch', doc: 'Vertical placement of each child in its cell (CSS align-items).' },
  justify: {
    type: ITEM,
    default: 'stretch',
    doc: 'Horizontal placement of each child in its cell (CSS justify-items).',
  },
};

function emitBackground(ctx: EmitContext): LeafOp | null {
  const p = ctx.props;
  const fill = p.fill as Paint | null;
  const paint = p.stroke as Paint | null;
  const strokeWidth = p.strokeWidth as number;
  const width = p.width as number | null;
  const height = p.height as number | null;
  if ((fill === null && (paint === null || strokeWidth <= 0)) || width === null || height === null) return null;
  if (width === 0 && height === 0) return null;
  const stroke =
    paint === null || strokeWidth <= 0
      ? null
      : {
          paint,
          width: strokeWidth,
          cap: 'butt' as const,
          join: 'miter' as const,
          miterLimit: 4,
          dash: null,
          dashOffset: 0,
          trim: null,
        };
  return {
    op: 'rect',
    id: ctx.id,
    matrix: ctx.matrix,
    opacity: ctx.opacity,
    blend: ctx.blend,
    rect: { x: -width / 2, y: -height / 2, width, height },
    radii: clampRadii(p.radius as Radii, width, height),
    fill,
    stroke,
  };
}

export const ROW: NodeTypeDef = {
  type: 'row',
  doc: 'Lays children out left to right (flexbox row).',
  props: { ...COMMON, ...FLEX },
  emit: emitBackground,
};

export const COLUMN: NodeTypeDef = {
  type: 'column',
  doc: 'Lays children out top to bottom (flexbox column).',
  props: { ...COMMON, ...FLEX },
  emit: emitBackground,
};

export const STACK: NodeTypeDef = {
  type: 'stack',
  doc: 'Overlays children in one cell, as large as the largest child; align and justify place each child.',
  props: { ...COMMON, ...CELL },
  emit: emitBackground,
};

export const GRID: NodeTypeDef = {
  type: 'grid',
  doc: 'Places children in rows of `columns` equal cells; each row is as tall as its tallest child.',
  props: {
    ...COMMON,
    ...CELL,
    columns: { type: { kind: 'number', min: 1 }, default: 2, doc: 'Cells per row.' },
  },
  emit: emitBackground,
};

export const CONTAINER_NODE_TYPES: readonly NodeTypeDef[] = [ROW, COLUMN, STACK, GRID];

type Anim<T> = Animatable<T>;
type Align = 'start' | 'center' | 'end' | 'stretch';

export type ContainerInput = NodeInput &
  CommonProps & {
    gap?: Anim<number>;
    padding?: Anim<number | [number, number, number, number]>;
    width?: Anim<number | null>;
    height?: Anim<number | null>;
    minWidth?: Anim<number | null>;
    maxWidth?: Anim<number | null>;
    minHeight?: Anim<number | null>;
    maxHeight?: Anim<number | null>;
    direction?: Anim<'ltr' | 'rtl'>;
    fill?: Anim<PaintInput | null>;
    stroke?: Anim<PaintInput | null>;
    strokeWidth?: Anim<number>;
    radius?: Anim<number | [number, number, number, number]>;
  };

export type FlexInput = ContainerInput & {
  align?: Anim<Align>;
  justify?: Anim<'start' | 'center' | 'end' | 'between' | 'around' | 'evenly'>;
  wrap?: Anim<boolean>;
};

export type CellInput = ContainerInput & { align?: Anim<Align>; justify?: Anim<Align> };
export type GridInput = CellInput & { columns?: Anim<number> };

type Raw = NodeInput & Record<string, unknown>;

/** Children left to right. */
export const row = (input: FlexInput = {}): NodeSpec => node('row', input as Raw);
/** Children top to bottom. */
export const column = (input: FlexInput = {}): NodeSpec => node('column', input as Raw);
/** Children on top of each other, in one cell. */
export const stack = (input: CellInput = {}): NodeSpec => node('stack', input as Raw);
/** Children in rows of `columns` equal cells. */
export const grid = (input: GridInput = {}): NodeSpec => node('grid', input as Raw);
