/**
 * Builders for the math node types. Each returns a NodeSpec, like `rect()` in
 * @omni/core; every prop takes a constant, an animation or an expression.
 */
import {
  type Animatable,
  type CommonProps,
  keyframes,
  type NodeInput,
  type NodeSpec,
  node,
  type PaintInput,
  type StrokeProps,
} from '@omni/core';
import type { Element } from './geometry/construct.ts';

type Base = NodeInput & CommonProps;
type Values = Record<string, number>;
type Range = [number, number];

const make = (type: string, input: object): NodeSpec => node(type, input as NodeInput & Record<string, unknown>);

export type TexInput = Base &
  StrokeProps & {
    /** TeX source; name terms with {{id: ...}}. Keyframes between expressions morph term by term. */
    tex: Animatable<string>;
    display?: Animatable<boolean>;
    /** Pixels per em (default 48). */
    size?: Animatable<number>;
    anchorX?: Animatable<number>;
    anchorY?: Animatable<number>;
    fill?: Animatable<PaintInput | null>;
    fillRule?: Animatable<'nonzero' | 'evenodd'>;
    /** Term colors by id. */
    colors?: Animatable<Record<string, string>>;
    unmatched?: Animatable<'fade' | 'scale'>;
    /** Term renames for morphs, from the earlier expression's ids to the later one's. */
    matches?: Animatable<Record<string, string>>;
  };

/** A TeX expression drawn as glyph outlines. */
export const tex = (input: TexInput): NodeSpec => make('tex', input);

export type TexStepsOptions = {
  /** When the first expression starts to change, in seconds (default 0). */
  start?: number;
  /** How long each expression holds before the next morph (default 1). */
  hold?: number;
  /** How long each morph takes (default 1). */
  morph?: number;
  /** Easing of each morph (default cubic-in-out). */
  easing?: string;
};

/**
 * Keyframes for a `tex` prop that steps through expressions: each one holds, then morphs into the next.
 * `tex({ tex: texSteps(['a+b', 'b+a']) })`.
 */
export function texSteps(steps: readonly string[], options: TexStepsOptions = {}) {
  const hold = options.hold ?? 1;
  const morph = options.morph ?? 1;
  const easing = options.easing ?? 'cubic-in-out';
  let t = options.start ?? 0;
  const frames: [number, string, string?][] = [[t, steps[0] ?? '']];
  steps.slice(1).forEach((step, i) => {
    if (i > 0) t += hold;
    frames.push([t, steps[i] as string]);
    t += morph;
    frames.push([t, step, easing]);
  });
  const unique = frames.filter((f, i) => i === 0 || f[0] > (frames[i - 1] as [number, string])[0]);
  return keyframes(unique.map(([time, value, e]) => (e === undefined ? [time, value] : [time, value, e])) as never);
}

export type GeometryInput = Base & {
  /** The construction, in order: points, lines, circles, ... built from earlier elements. */
  elements: Animatable<Element[]>;
  /** Named numbers element expressions read. */
  values?: Animatable<Values>;
  /** Draw element k while build goes from k to k + 1; null draws all. */
  build?: Animatable<number | null>;
  extent?: Animatable<[number, number, number, number]>;
  stroke?: Animatable<PaintInput | null>;
  strokeWidth?: Animatable<number>;
  fill?: Animatable<PaintInput | null>;
  pointRadius?: Animatable<number>;
  pointFill?: Animatable<PaintInput | null>;
  angleRadius?: Animatable<number>;
  labelSize?: Animatable<number>;
  labelFill?: Animatable<PaintInput | null>;
  labelGap?: Animatable<number>;
};

/** A geometry construction with labels placed clear of other marks. */
export const geometry = (input: GeometryInput): NodeSpec => make('geometry', input);

export type FrameInput = {
  xRange?: Animatable<Range>;
  yRange?: Animatable<Range>;
  width?: Animatable<number>;
  height?: Animatable<number>;
};

type CurveStyle = {
  stroke?: Animatable<PaintInput | null>;
  strokeWidth?: Animatable<number>;
  dash?: Animatable<number[]>;
  draw?: Animatable<number>;
};

export type AxesInput = Base &
  FrameInput & {
    xStep?: Animatable<number>;
    yStep?: Animatable<number>;
    ticks?: Animatable<boolean>;
    tickSize?: Animatable<number>;
    labels?: Animatable<boolean>;
    labelSize?: Animatable<number>;
    labelFill?: Animatable<PaintInput | null>;
    arrows?: Animatable<boolean>;
    xLabel?: Animatable<string>;
    yLabel?: Animatable<string>;
    stroke?: Animatable<PaintInput | null>;
    strokeWidth?: Animatable<number>;
    draw?: Animatable<number>;
  };
export const axes = (input: AxesInput = {}): NodeSpec => make('plot.axes', input);

export type GridInput = Base &
  FrameInput & {
    xStep?: Animatable<number>;
    yStep?: Animatable<number>;
    subdivisions?: Animatable<number>;
    stroke?: Animatable<PaintInput | null>;
    strokeWidth?: Animatable<number>;
    draw?: Animatable<number>;
  };
export const grid = (input: GridInput = {}): NodeSpec => make('plot.grid', input);

export type NumberLineInput = Base & {
  range?: Animatable<Range>;
  step?: Animatable<number>;
  length?: Animatable<number>;
  ticks?: Animatable<boolean>;
  tickSize?: Animatable<number>;
  labels?: Animatable<boolean>;
  labelSize?: Animatable<number>;
  labelFill?: Animatable<PaintInput | null>;
  arrows?: Animatable<boolean>;
  marks?: Animatable<number[]>;
  markRadius?: Animatable<number>;
  markFill?: Animatable<PaintInput | null>;
  stroke?: Animatable<PaintInput | null>;
  strokeWidth?: Animatable<number>;
  draw?: Animatable<number>;
};
export const numberLine = (input: NumberLineInput = {}): NodeSpec => make('plot.numberline', input);

export type FunctionPlotInput = Base &
  FrameInput &
  CurveStyle & {
    /** y as an expression in x, for example "tan(x)". */
    fn: Animatable<string>;
    values?: Animatable<Values>;
    domain?: Animatable<Range | []>;
    samples?: Animatable<number>;
    tolerance?: Animatable<number>;
    tangent?: Animatable<number | null>;
    tangentLength?: Animatable<number>;
    tangentStroke?: Animatable<PaintInput | null>;
    tangentWidth?: Animatable<number>;
    tangentDot?: Animatable<number>;
  };
export const plotFunction = (input: FunctionPlotInput): NodeSpec => make('plot.function', input);

export type ParametricInput = Base &
  FrameInput &
  CurveStyle & {
    /** x(t) and y(t) as expressions in t. */
    xt: Animatable<string>;
    yt: Animatable<string>;
    range?: Animatable<Range>;
    values?: Animatable<Values>;
    samples?: Animatable<number>;
    tolerance?: Animatable<number>;
  };
export const parametric = (input: ParametricInput): NodeSpec => make('plot.parametric', input);

export type ImplicitInput = Base &
  FrameInput &
  CurveStyle & {
    /** F(x, y); the curve is F = 0. */
    fn: Animatable<string>;
    values?: Animatable<Values>;
    resolution?: Animatable<number>;
  };
export const implicitCurve = (input: ImplicitInput): NodeSpec => make('plot.implicit', input);

export type FieldInput = Base &
  FrameInput & {
    fx: Animatable<string>;
    fy: Animatable<string>;
    values?: Animatable<Values>;
    spacing?: Animatable<number>;
    length?: Animatable<number>;
    normalize?: Animatable<boolean>;
    stroke?: Animatable<PaintInput | null>;
    strokeWidth?: Animatable<number>;
    draw?: Animatable<number>;
  };
export const vectorField = (input: FieldInput): NodeSpec => make('plot.field', input);
