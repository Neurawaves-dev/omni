import type { ColorInput } from '../color.ts';
import { type ExprFn, expr } from '../expr.ts';
import type { BlendMode } from '../frame-state.ts';
import type {
  Composition,
  ConstProp,
  DriverProp,
  ExprProp,
  KeyframesProp,
  LayoutSpec,
  Prop,
  SpringProp,
  TimeOp,
  TimeRef,
  TweenProp,
} from '../ir/types.ts';
import type { Json, JsonObject } from '../json.ts';

/** A node before it gets an id and joins a composition. Builders return these; composition() flattens them. */
export type NodeSpec = {
  readonly type: string;
  readonly id?: string;
  readonly props: Readonly<Record<string, Prop>>;
  readonly children: readonly NodeSpec[];
  readonly window?: [TimeRef, TimeRef];
  readonly time?: readonly TimeOp[];
  readonly layout?: LayoutSpec;
  readonly meta?: JsonObject;
  /** Set by nest(): a whole composition inlined under this group. */
  readonly nested?: Composition;
};

type Animation = KeyframesProp | TweenProp | SpringProp | DriverProp | ExprProp | ConstProp;

/** A prop value: a constant, an animation from keyframes()/tween()/spring()/driver(), or an expression function. */
export type Animatable<T> = T | Animation | ExprFn<T>;

export type GradientStopInput = { offset: number; color: ColorInput };
export type PaintInput =
  | ColorInput
  | { type: 'solid'; color: ColorInput }
  | {
      type: 'linear';
      from: [number, number];
      to: [number, number];
      stops: GradientStopInput[];
      spread?: 'pad' | 'repeat' | 'mirror';
    }
  | {
      type: 'radial';
      center: [number, number];
      radius: number;
      stops: GradientStopInput[];
      spread?: 'pad' | 'repeat' | 'mirror';
    }
  | { type: 'conic'; center: [number, number]; angle?: number; stops: GradientStopInput[] };

export type ClipInput =
  | {
      shape: 'rect';
      x?: number;
      y?: number;
      width: number;
      height: number;
      radius?: number | [number, number, number, number];
    }
  | { shape: 'ellipse'; x?: number; y?: number; width: number; height: number }
  | { shape: 'path'; d: string; fillRule?: 'nonzero' | 'evenodd' };

export type NodeInput = {
  /** A stable name agents can refer to. Leave it out to get an id derived from the node's path. */
  id?: string;
  children?: readonly NodeSpec[];
  /** Visible while local time is in [start, end). */
  window?: [TimeRef, TimeRef];
  time?: readonly TimeOp[];
  layout?: LayoutSpec;
  meta?: JsonObject;
};

export type CommonProps = {
  x?: Animatable<number>;
  y?: Animatable<number>;
  rotation?: Animatable<number>;
  scale?: Animatable<number>;
  scaleX?: Animatable<number>;
  scaleY?: Animatable<number>;
  skewX?: Animatable<number>;
  skewY?: Animatable<number>;
  originX?: Animatable<number>;
  originY?: Animatable<number>;
  opacity?: Animatable<number>;
  visible?: Animatable<boolean>;
  zIndex?: Animatable<number>;
  blend?: Animatable<BlendMode>;
};

export type StrokeProps = {
  stroke?: Animatable<PaintInput | null>;
  strokeWidth?: Animatable<number>;
  strokeCap?: Animatable<'butt' | 'round' | 'square'>;
  strokeJoin?: Animatable<'miter' | 'round' | 'bevel'>;
  strokeMiter?: Animatable<number>;
  dash?: Animatable<number[]>;
  dashOffset?: Animatable<number>;
  trimStart?: Animatable<number>;
  trimEnd?: Animatable<number>;
  trimOffset?: Animatable<number>;
};

export type GroupInput = NodeInput & CommonProps & { clip?: Animatable<ClipInput | null> };
export type RectInput = NodeInput &
  CommonProps &
  StrokeProps & {
    width?: Animatable<number>;
    height?: Animatable<number>;
    radius?: Animatable<number | [number, number, number, number]>;
    fill?: Animatable<PaintInput | null>;
  };
export type EllipseInput = NodeInput &
  CommonProps &
  StrokeProps & { width?: Animatable<number>; height?: Animatable<number>; fill?: Animatable<PaintInput | null> };
export type PathInput = NodeInput &
  CommonProps &
  StrokeProps & {
    d?: Animatable<string>;
    fillRule?: Animatable<'nonzero' | 'evenodd'>;
    fill?: Animatable<PaintInput | null>;
  };
export type ImageInput = NodeInput &
  CommonProps & {
    asset: Animatable<string>;
    width?: Animatable<number | null>;
    height?: Animatable<number | null>;
    fit?: Animatable<'fill' | 'contain' | 'cover' | 'none'>;
    sampling?: Animatable<'nearest' | 'linear' | 'cubic'>;
  };

const STRUCTURAL = new Set(['id', 'children', 'window', 'time', 'layout', 'meta']);

/** Turn builder values into IR props: functions become TS expressions, everything else is kept. */
export function toProp(value: unknown): Prop {
  if (typeof value === 'function') return expr(value as ExprFn);
  return value as Prop;
}

/** A node of any registered type. The typed builders (rect, group, ...) call this. */
export function node(type: string, input: NodeInput & Record<string, unknown> = {}): NodeSpec {
  const props: Record<string, Prop> = {};
  for (const [key, value] of Object.entries(input)) {
    if (STRUCTURAL.has(key) || value === undefined) continue;
    props[key] = toProp(value);
  }
  return {
    type,
    props,
    children: input.children ?? [],
    ...(input.id === undefined ? {} : { id: input.id }),
    ...(input.window === undefined ? {} : { window: input.window }),
    ...(input.time === undefined ? {} : { time: input.time }),
    ...(input.layout === undefined ? {} : { layout: input.layout }),
    ...(input.meta === undefined ? {} : { meta: input.meta }),
  };
}

export const group = (input: GroupInput = {}): NodeSpec => node('group', input as NodeInput & Record<string, unknown>);
export const rect = (input: RectInput = {}): NodeSpec => node('rect', input as NodeInput & Record<string, unknown>);
export const ellipse = (input: EllipseInput = {}): NodeSpec =>
  node('ellipse', input as NodeInput & Record<string, unknown>);
export const path = (input: PathInput = {}): NodeSpec => node('path', input as NodeInput & Record<string, unknown>);
export const image = (input: ImageInput): NodeSpec => node('image', input as NodeInput & Record<string, unknown>);

/** A copy of a spec with some fields replaced. */
export function withSpec(spec: NodeSpec, changes: Partial<Omit<NodeSpec, 'type'>>): NodeSpec {
  return { ...spec, ...changes };
}

export type { Json };
