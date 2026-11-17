/** Function, parametric and implicit curves, and vector fields. */
import {
  BOOL,
  type EmitContext,
  type LeafOp,
  NON_NEGATIVE,
  NUMBER,
  PAINT,
  type Paint,
  type PropDef,
  STRING,
  themedProps,
  UNIT,
} from '@omni/core';
import { mathError } from '../errors.ts';
import { compileExpr, type Scope } from '../expr.ts';
import { BLENDED_JSON } from '../json-lerp.ts';
import { FRAME_PROPS, type Frame, frameOf, polylinesPath, type Vec } from './frame.ts';
import { marchingSquares } from './implicit.ts';
import { arrowHead, dotOp, fillOp, strokeOp } from './ops.ts';
import { clipPolyline, type Sampled, sampleCurve } from './sample.ts';

const VALUES: PropDef = {
  type: BLENDED_JSON,
  default: {},
  doc: 'Named numbers the expressions read, for example { "a": 2 }. Tweens blend every number.',
};

const CURVE_STYLE: Record<string, PropDef> = {
  stroke: { type: PAINT, default: '#000000' },
  strokeWidth: { type: NON_NEGATIVE, default: 4 },
  dash: { type: { kind: 'numbers' }, default: [], doc: 'Dash intervals in pixels; [] for a solid line.' },
  draw: { type: UNIT, default: 1, doc: 'Draw-on progress along the whole curve, 0 to 1.' },
};

const SAMPLING: Record<string, PropDef> = {
  samples: { type: NON_NEGATIVE, default: 64, doc: 'Equal steps before adaptive refinement.' },
  tolerance: {
    type: NON_NEGATIVE,
    default: 0.25,
    doc: 'Largest distance between the drawn chords and the curve, in pixels.',
  },
};

function scopeOf(values: unknown, id: string): Scope {
  if (values === null || typeof values !== 'object' || Array.isArray(values)) {
    throw mathError('OMNI_MATH_BAD_EXPR', `Plot "${id}": values must be an object of numbers.`, {
      path: `nodes.${id}.props.values`,
    });
  }
  for (const [k, v] of Object.entries(values)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw mathError('OMNI_MATH_BAD_EXPR', `Plot "${id}": value "${k}" must be a finite number.`, {
        path: `nodes.${id}.props.values.${k}`,
      });
    }
  }
  return values as Scope;
}

/** Compile `src` over the variables and the node's values; the function takes the variables in order. */
function bind(
  src: string,
  vars: readonly string[],
  values: Scope,
  id: string,
  prop: string,
): (...v: number[]) => number {
  const names = [...new Set([...vars, ...Object.keys(values)])].sort();
  let fn: (scope: Scope) => number;
  try {
    fn = compileExpr(src, names);
  } catch (error) {
    throw mathError('OMNI_MATH_BAD_EXPR', `Plot "${id}", ${prop}: ${(error as Error).message}`, {
      path: `nodes.${id}.props.${prop}`,
      cause: error,
    });
  }
  const scope: Record<string, number> = { ...values };
  return (...v) => {
    for (let i = 0; i < vars.length; i++) scope[vars[i] as string] = v[i] as number;
    return fn(scope);
  };
}

const clipBox = (fr: Frame): [number, number, number, number] => [
  -fr.width / 2,
  -fr.height / 2,
  fr.width / 2,
  fr.height / 2,
];

function sampling(p: Readonly<Record<string, unknown>>, fr: Frame) {
  return {
    samples: p.samples as number,
    tolerance: Math.max(0.01, p.tolerance as number),
    clip: clipBox(fr),
    margin: (p.strokeWidth as number) + 2,
  };
}

/** Sample a plot.function node's curve: pieces in local pixels and the x values where it breaks. */
export function sampleFunctionPlot(p: Readonly<Record<string, unknown>>, id = 'plot'): Sampled & { frame: Frame } {
  const fr = frameOf(p, id);
  const f = bind(p.fn as string, ['x'], scopeOf(p.values, id), id, 'fn');
  const [d0 = fr.x0, d1 = fr.x1] = p.domain as number[];
  const lo = Math.max(fr.x0, Math.min(d0, d1));
  const hi = Math.min(fr.x1, Math.max(d0, d1));
  if (!(hi > lo)) return { pieces: [], breaks: [], evaluations: 0, frame: fr };
  const sampled = sampleCurve((x) => fr.toLocal(x, f(x)), lo, hi, sampling(p, fr));
  return { ...sampled, frame: fr };
}

const dashOf = (p: Readonly<Record<string, unknown>>): number[] | null => {
  const d = (p.dash as number[]).map((v) => Math.max(0, v));
  return d.length === 0 || d.every((v) => v === 0) ? null : d.length % 2 === 1 ? [...d, ...d] : d;
};

export const functionNode = {
  type: 'plot.function',
  themeDefaults: themedProps({ stroke: 'color.accent', strokeWidth: 'shape.stroke.regular' }),
  doc: 'The graph of y = fn(x) in the plot frame, sampled adaptively; poles and jumps break the curve instead of joining it. An optional moving tangent.',
  props: {
    ...FRAME_PROPS,
    fn: {
      type: STRING,
      default: 'x',
      doc: 'y as an expression in x and the names in `values`, for example "sin(x) / x".',
    },
    values: VALUES,
    domain: { type: { kind: 'numbers' }, default: [], doc: '[from, to] in x; [] uses the whole xRange.' },
    ...SAMPLING,
    ...CURVE_STYLE,
    tangent: {
      type: NUMBER,
      default: null,
      nullable: true,
      doc: 'x where a tangent line touches the curve; null for none. It fades in with `draw`.',
    },
    tangentLength: { type: NON_NEGATIVE, default: 260, doc: 'Tangent length in pixels.' },
    tangentStroke: { type: PAINT, default: null, doc: 'Tangent paint; null uses the curve paint.' },
    tangentWidth: { type: NON_NEGATIVE, default: 3 },
    tangentDot: { type: NON_NEGATIVE, default: 8, doc: 'Radius of the dot at the touch point.' },
  } satisfies Record<string, PropDef>,
  emit: (ctx: EmitContext): LeafOp[] | null => {
    const p = ctx.props;
    const s = sampleFunctionPlot(p, ctx.id);
    const paint = p.stroke as Paint | null;
    const ops: (LeafOp | null)[] = [
      strokeOp(ctx, polylinesPath(s.pieces), paint, p.strokeWidth as number, {
        draw: p.draw as number,
        dash: dashOf(p),
      }),
    ];
    const x0 = p.tangent as number | null;
    const drawn = p.draw as number;
    if (x0 !== null && drawn > 0 && x0 >= s.frame.x0 && x0 <= s.frame.x1) {
      const fr = s.frame;
      const f = bind(p.fn as string, ['x'], scopeOf(p.values, ctx.id), ctx.id, 'fn');
      const h = (fr.x1 - fr.x0) * 1e-5;
      const a = fr.toLocal(x0 - h, f(x0 - h));
      const b = fr.toLocal(x0 + h, f(x0 + h));
      const c = fr.toLocal(x0, f(x0));
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l = Math.hypot(dx, dy);
      if (Number.isFinite(l) && l > 0 && c.every(Number.isFinite)) {
        const u: Vec = [dx / l, dy / l];
        const half = (p.tangentLength as number) / 2;
        const tPaint = (p.tangentStroke as Paint | null) ?? paint;
        const line = clipPolyline(
          [
            [c[0] - u[0] * half, c[1] - u[1] * half],
            [c[0] + u[0] * half, c[1] + u[1] * half],
          ],
          clipBox(fr),
        );
        ops.push(strokeOp(ctx, polylinesPath(line), tPaint, p.tangentWidth as number, { opacity: drawn }));
        ops.push(dotOp(ctx, c, p.tangentDot as number, tPaint, drawn));
      }
    }
    const out = ops.filter((o): o is LeafOp => o !== null);
    return out.length === 0 ? null : out;
  },
};

export const parametricNode = {
  type: 'plot.parametric',
  themeDefaults: themedProps({ stroke: 'color.accent2', strokeWidth: 'shape.stroke.regular' }),
  doc: 'The curve (x(t), y(t)) for t over `range`, in the plot frame, sampled adaptively with breaks at poles and jumps.',
  props: {
    ...FRAME_PROPS,
    xt: { type: STRING, default: 'cos(t)', doc: 'x(t): x as an expression in t and the names in `values`.' },
    yt: { type: STRING, default: 'sin(t)', doc: 'y(t).' },
    range: { type: { kind: 'numbers' }, default: [0, 2 * Math.PI], doc: '[from, to] of t.' },
    values: VALUES,
    ...SAMPLING,
    ...CURVE_STYLE,
  } satisfies Record<string, PropDef>,
  emit: (ctx: EmitContext): LeafOp[] | null => {
    const p = ctx.props;
    const fr = frameOf(p, ctx.id);
    const values = scopeOf(p.values, ctx.id);
    const fx = bind(p.xt as string, ['t'], values, ctx.id, 'xt');
    const fy = bind(p.yt as string, ['t'], values, ctx.id, 'yt');
    const [t0 = 0, t1 = 1] = p.range as number[];
    if (!(t1 !== t0)) return null;
    const s = sampleCurve((t) => fr.toLocal(fx(t), fy(t)), t0, t1, sampling(p, fr));
    const op = strokeOp(ctx, polylinesPath(s.pieces), p.stroke as Paint | null, p.strokeWidth as number, {
      draw: p.draw as number,
      dash: dashOf(p),
    });
    return op === null ? null : [op];
  },
};

export const implicitNode = {
  type: 'plot.implicit',
  themeDefaults: themedProps({ stroke: 'color.accent', strokeWidth: 'shape.stroke.regular' }),
  doc: 'The curve fn(x, y) = 0 in the plot frame, traced by marching squares.',
  props: {
    ...FRAME_PROPS,
    fn: { type: STRING, default: 'x^2 + y^2 - 4', doc: 'F(x, y) as an expression; the curve is where it is 0.' },
    values: VALUES,
    resolution: { type: NON_NEGATIVE, default: 120, doc: 'Grid cells across the plot width.' },
    ...CURVE_STYLE,
  } satisfies Record<string, PropDef>,
  emit: (ctx: EmitContext): LeafOp[] | null => {
    const p = ctx.props;
    const fr = frameOf(p, ctx.id);
    const f = bind(p.fn as string, ['x', 'y'], scopeOf(p.values, ctx.id), ctx.id, 'fn');
    const traced = marchingSquares(
      (px, py) => {
        const [x, y] = fr.toData(px, py);
        return f(x, y);
      },
      clipBox(fr),
      { resolution: Math.max(4, p.resolution as number) },
    );
    let d = '';
    traced.lines.forEach((line, i) => {
      const pts = traced.closed[i] ? line.slice(0, -1) : line;
      d += polylinesPath([pts], traced.closed[i]);
    });
    const op = strokeOp(ctx, d, p.stroke as Paint | null, p.strokeWidth as number, {
      draw: p.draw as number,
      dash: dashOf(p),
    });
    return op === null ? null : [op];
  },
};

export const fieldNode = {
  type: 'plot.field',
  themeDefaults: themedProps({ stroke: 'color.muted', strokeWidth: 'shape.stroke.thin' }),
  doc: 'A vector field (fx(x, y), fy(x, y)) drawn as arrows on a grid over the plot frame, scaled by magnitude.',
  props: {
    ...FRAME_PROPS,
    fx: { type: STRING, default: '-y', doc: 'The x component as an expression in x, y and the names in `values`.' },
    fy: { type: STRING, default: 'x' },
    values: VALUES,
    spacing: { type: NON_NEGATIVE, default: 60, doc: 'Pixels between arrows.' },
    length: { type: NON_NEGATIVE, default: 48, doc: 'Length of the longest arrow, in pixels.' },
    normalize: { type: BOOL, default: false, doc: 'Draw every arrow at full length (direction only).' },
    stroke: { type: PAINT, default: '#000000' },
    strokeWidth: { type: NON_NEGATIVE, default: 2.5 },
    draw: { type: UNIT, default: 1, doc: 'Arrows grow from 0 to full length.' },
  } satisfies Record<string, PropDef>,
  emit: (ctx: EmitContext): LeafOp[] | null => {
    const p = ctx.props;
    const fr = frameOf(p, ctx.id);
    const values = scopeOf(p.values, ctx.id);
    const fx = bind(p.fx as string, ['x', 'y'], values, ctx.id, 'fx');
    const fy = bind(p.fy as string, ['x', 'y'], values, ctx.id, 'fy');
    const spacing = Math.max(8, p.spacing as number);
    const nx = Math.max(1, Math.floor(fr.width / spacing));
    const ny = Math.max(1, Math.floor(fr.height / spacing));
    const sx = fr.width / (fr.x1 - fr.x0);
    const sy = fr.height / (fr.y1 - fr.y0);
    const arrows: { c: Vec; v: Vec; m: number }[] = [];
    let max = 0;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c: Vec = [-fr.width / 2 + (i + 0.5) * (fr.width / nx), -fr.height / 2 + (j + 0.5) * (fr.height / ny)];
        const [x, y] = fr.toData(c[0], c[1]);
        // Screen direction: x right, y up in data is up on screen.
        const v: Vec = [fx(x, y) * sx, -fy(x, y) * sy];
        const m = Math.hypot(v[0], v[1]);
        if (!Number.isFinite(m)) continue;
        arrows.push({ c, v, m });
        if (m > max) max = m;
      }
    }
    const length = (p.length as number) * (p.draw as number);
    if (max === 0 || length <= 0) return null;
    const shafts: Vec[][] = [];
    let heads = '';
    const width = p.strokeWidth as number;
    for (const a of arrows) {
      if (a.m === 0) continue;
      const l = (p.normalize as boolean) ? length : (length * a.m) / max;
      if (l < 1) continue;
      const u: Vec = [a.v[0] / a.m, a.v[1] / a.m];
      const tail: Vec = [a.c[0] - (u[0] * l) / 2, a.c[1] - (u[1] * l) / 2];
      const tip: Vec = [a.c[0] + (u[0] * l) / 2, a.c[1] + (u[1] * l) / 2];
      const head = Math.min(l * 0.45, width * 4 + 4);
      shafts.push([tail, [tip[0] - u[0] * head * 0.7, tip[1] - u[1] * head * 0.7]]);
      heads += arrowHead(tip, u, head, head * 0.8);
    }
    const paint = p.stroke as Paint | null;
    const out = [strokeOp(ctx, polylinesPath(shafts), paint, width, { cap: 'butt' }), fillOp(ctx, heads, paint)].filter(
      (o): o is LeafOp => o !== null,
    );
    return out.length === 0 ? null : out;
  },
};
