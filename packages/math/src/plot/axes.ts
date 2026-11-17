/** Axes, grids and number lines. */
import {
  BOOL,
  type EmitContext,
  type LeafOp,
  NON_NEGATIVE,
  PAINT,
  type Paint,
  type PropDef,
  STRING,
  themedProps,
  UNIT,
} from '@omni/core';
import { mathError } from '../errors.ts';
import { FRAME_PROPS, frameOf, niceStep, polylinesPath, ticks, tickTex, type Vec } from './frame.ts';
import { arrowHead, dotOp, fillOp, labelOps, strokeOp } from './ops.ts';

const STEP: PropDef = { type: NON_NEGATIVE, default: 0, doc: 'Tick spacing in data units; 0 picks a round step.' };

export const AXES_PROPS: Record<string, PropDef> = {
  ...FRAME_PROPS,
  xStep: STEP,
  yStep: STEP,
  ticks: { type: BOOL, default: true },
  tickSize: { type: NON_NEGATIVE, default: 10 },
  labels: { type: BOOL, default: true, doc: 'Number labels at the ticks (TeX).' },
  labelSize: { type: NON_NEGATIVE, default: 24 },
  labelFill: { type: PAINT, default: '#000000' },
  arrows: { type: BOOL, default: true },
  xLabel: { type: STRING, default: '', doc: 'TeX at the end of the x axis, for example "x".' },
  yLabel: { type: STRING, default: '' },
  stroke: { type: PAINT, default: '#000000' },
  strokeWidth: { type: NON_NEGATIVE, default: 2 },
  draw: { type: UNIT, default: 1, doc: 'Draw-on progress: the axes grow from 0 to 1.' },
};

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);

export const axesNode = {
  type: 'plot.axes',
  themeDefaults: themedProps({ stroke: 'color.ink', labelFill: 'color.muted', strokeWidth: 'shape.stroke.thin' }),
  doc: 'x and y axes over a data range, with ticks, number labels, arrows and axis labels. Shares its frame (xRange, yRange, width, height) with the other plot nodes.',
  props: AXES_PROPS,
  emit: (ctx: EmitContext): LeafOp[] | null => {
    const p = ctx.props;
    const fr = frameOf(p, ctx.id);
    const draw = p.draw as number;
    if (draw <= 0) return null;
    const paint = p.stroke as Paint | null;
    const labelPaint = p.labelFill as Paint | null;
    const width = p.strokeWidth as number;
    const tick = p.tickSize as number;
    const size = p.labelSize as number;
    const ax = clamp(0, fr.x0, fr.x1);
    const ay = clamp(0, fr.y0, fr.y1);
    const [, yAxisY] = fr.toLocal(ax, ay);
    const [xAxisX] = fr.toLocal(ax, ay);
    const left = -fr.width / 2;
    const right = fr.width / 2;
    const top = -fr.height / 2;
    const bottom = fr.height / 2;
    const head = Math.max(10, width * 5);
    const arrows = p.arrows as boolean;
    const ops: (LeafOp | null)[] = [
      strokeOp(
        ctx,
        polylinesPath([
          [
            [left, yAxisY],
            [right - (arrows ? head * 0.6 : 0), yAxisY],
          ],
        ]),
        paint,
        width,
        {
          draw,
          cap: 'butt',
        },
      ),
      strokeOp(
        ctx,
        polylinesPath([
          [
            [xAxisX, bottom],
            [xAxisX, top + (arrows ? head * 0.6 : 0)],
          ],
        ]),
        paint,
        width,
        {
          draw,
          cap: 'butt',
        },
      ),
    ];
    if (arrows) {
      ops.push(fillOp(ctx, arrowHead([right, yAxisY], [1, 0], head, head * 0.8), paint, draw));
      ops.push(fillOp(ctx, arrowHead([xAxisX, top], [0, -1], head, head * 0.8), paint, draw));
    }
    const xStep = (p.xStep as number) || niceStep(fr.x1 - fr.x0);
    const yStep = (p.yStep as number) || niceStep(fr.y1 - fr.y0);
    const xs = ticks(fr.x0, fr.x1, xStep).filter((x) => Math.abs(x - ax) > xStep * 1e-6);
    const ys = ticks(fr.y0, fr.y1, yStep).filter((y) => Math.abs(y - ay) > yStep * 1e-6);
    const labels: LeafOp[] = [];
    if (p.ticks as boolean) {
      const marks: Vec[][] = [];
      for (const x of xs) {
        const [px] = fr.toLocal(x, ay);
        if (px > right - head) continue;
        marks.push([
          [px, yAxisY - tick / 2],
          [px, yAxisY + tick / 2],
        ]);
      }
      for (const y of ys) {
        const [, py] = fr.toLocal(ax, y);
        if (py < top + head) continue;
        marks.push([
          [xAxisX - tick / 2, py],
          [xAxisX + tick / 2, py],
        ]);
      }
      ops.push(strokeOp(ctx, polylinesPath(marks), paint, width, { opacity: draw, cap: 'butt' }));
    }
    if (p.labels as boolean) {
      for (const x of xs) {
        const [px] = fr.toLocal(x, ay);
        if (px > right - head) continue;
        labels.push(...labelOps(ctx, tickTex(x, xStep), [px, yAxisY + tick / 2 + 6], size, labelPaint, [0.5, 0], draw));
      }
      for (const y of ys) {
        const [, py] = fr.toLocal(ax, y);
        if (py < top + head) continue;
        labels.push(...labelOps(ctx, tickTex(y, yStep), [xAxisX - tick / 2 - 6, py], size, labelPaint, [1, 0.5], draw));
      }
    }
    const xLabel = p.xLabel as string;
    const yLabel = p.yLabel as string;
    labels.push(...labelOps(ctx, xLabel, [right, yAxisY + tick / 2 + 8], size * 1.15, labelPaint, [1, 0], draw));
    labels.push(...labelOps(ctx, yLabel, [xAxisX + tick / 2 + 10, top], size * 1.15, labelPaint, [0, 0], draw));
    const out = [...ops.filter((o): o is LeafOp => o !== null), ...labels];
    return out.length === 0 ? null : out;
  },
};

export const GRID_PROPS: Record<string, PropDef> = {
  ...FRAME_PROPS,
  xStep: STEP,
  yStep: STEP,
  subdivisions: { type: NON_NEGATIVE, default: 0, doc: 'Minor lines between major ones, drawn at half opacity.' },
  stroke: { type: PAINT, default: '#9ca3af' },
  strokeWidth: { type: NON_NEGATIVE, default: 1 },
  draw: { type: UNIT, default: 1 },
};

export const gridNode = {
  type: 'plot.grid',
  themeDefaults: themedProps({
    stroke: 'color.grid',
    strokeWidth: (t) =>
      typeof t['shape.stroke.thin'] === 'number' ? Math.max(1, t['shape.stroke.thin'] / 2) : undefined,
  }),
  doc: 'A coordinate grid over the plot frame: major lines at the tick steps, optional minor lines between them.',
  props: GRID_PROPS,
  emit: (ctx: EmitContext): LeafOp[] | null => {
    const p = ctx.props;
    const fr = frameOf(p, ctx.id);
    const draw = p.draw as number;
    const xStep = (p.xStep as number) || niceStep(fr.x1 - fr.x0);
    const yStep = (p.yStep as number) || niceStep(fr.y1 - fr.y0);
    const sub = Math.floor(p.subdivisions as number);
    const lines = (sx: number, sy: number): Vec[][] => [
      ...ticks(fr.x0, fr.x1, sx).map((x): Vec[] => [fr.toLocal(x, fr.y0), fr.toLocal(x, fr.y1)]),
      ...ticks(fr.y0, fr.y1, sy).map((y): Vec[] => [fr.toLocal(fr.x0, y), fr.toLocal(fr.x1, y)]),
    ];
    const paint = p.stroke as Paint | null;
    const width = p.strokeWidth as number;
    const ops: (LeafOp | null)[] = [];
    if (sub > 0) {
      const minor = lines(xStep / (sub + 1), yStep / (sub + 1));
      ops.push(strokeOp(ctx, polylinesPath(minor), paint, width * 0.75, { draw, opacity: 0.5, cap: 'butt' }));
    }
    ops.push(strokeOp(ctx, polylinesPath(lines(xStep, yStep)), paint, width, { draw, cap: 'butt' }));
    const out = ops.filter((o): o is LeafOp => o !== null);
    return out.length === 0 ? null : out;
  },
};

export const NUMBER_LINE_PROPS: Record<string, PropDef> = {
  range: { type: { kind: 'numbers' }, default: [-5, 5], doc: '[min, max] of the line.' },
  step: { type: NON_NEGATIVE, default: 1, doc: 'Tick spacing; 0 picks a round step.' },
  length: { type: NON_NEGATIVE, default: 800, doc: 'Length in pixels, centered on the origin.' },
  ticks: { type: BOOL, default: true },
  tickSize: { type: NON_NEGATIVE, default: 14 },
  labels: { type: BOOL, default: true },
  labelSize: { type: NON_NEGATIVE, default: 28 },
  labelFill: { type: PAINT, default: '#000000' },
  arrows: { type: BOOL, default: true, doc: 'Arrowheads at both ends.' },
  marks: { type: { kind: 'numbers' }, default: [], doc: 'Values to mark with a dot.' },
  markRadius: { type: NON_NEGATIVE, default: 8 },
  markFill: { type: PAINT, default: null, doc: 'Dot paint; null uses the stroke paint.' },
  stroke: { type: PAINT, default: '#000000' },
  strokeWidth: { type: NON_NEGATIVE, default: 3 },
  draw: { type: UNIT, default: 1 },
};

export const numberLineNode = {
  type: 'plot.numberline',
  themeDefaults: themedProps({ stroke: 'color.ink', labelFill: 'color.muted', strokeWidth: 'shape.stroke.regular' }),
  doc: 'A horizontal number line centered on its origin, with ticks, number labels, arrows and marked values.',
  props: NUMBER_LINE_PROPS,
  emit: (ctx: EmitContext): LeafOp[] | null => {
    const p = ctx.props;
    const [lo = Number.NaN, hi = Number.NaN] = p.range as number[];
    const length = p.length as number;
    if (!(hi > lo) || !(length > 0)) {
      throw mathError('OMNI_MATH_BAD_PLOT', `Number line "${ctx.id}" needs a range [min, max] with min < max.`, {
        path: `nodes.${ctx.id}.props.range`,
      });
    }
    const draw = p.draw as number;
    if (draw <= 0) return null;
    const pad = (p.arrows as boolean) ? 28 : 0;
    const inner = length - 2 * pad;
    const at = (v: number): number => -length / 2 + pad + ((v - lo) / (hi - lo)) * inner;
    const paint = p.stroke as Paint | null;
    const width = p.strokeWidth as number;
    const head = Math.max(12, width * 4);
    const ops: (LeafOp | null)[] = [
      strokeOp(
        ctx,
        polylinesPath([
          [
            [-length / 2 + (pad ? head * 0.6 : 0), 0],
            [length / 2 - (pad ? head * 0.6 : 0), 0],
          ],
        ]),
        paint,
        width,
        {
          draw,
          cap: 'butt',
        },
      ),
    ];
    if (pad > 0) {
      ops.push(fillOp(ctx, arrowHead([length / 2, 0], [1, 0], head, head * 0.8), paint, draw));
      ops.push(fillOp(ctx, arrowHead([-length / 2, 0], [-1, 0], head, head * 0.8), paint, draw));
    }
    const step = (p.step as number) || niceStep(hi - lo);
    const values = ticks(lo, hi, step);
    const tick = p.tickSize as number;
    if (p.ticks as boolean) {
      const marks = values.map((v): Vec[] => [
        [at(v), -tick / 2],
        [at(v), tick / 2],
      ]);
      ops.push(strokeOp(ctx, polylinesPath(marks), paint, width * 0.8, { opacity: draw, cap: 'butt' }));
    }
    const labels: LeafOp[] = [];
    if (p.labels as boolean) {
      for (const v of values) {
        labels.push(
          ...labelOps(
            ctx,
            tickTex(v, step),
            [at(v), tick / 2 + 8],
            p.labelSize as number,
            p.labelFill as Paint | null,
            [0.5, 0],
            draw,
          ),
        );
      }
    }
    const dotPaint = (p.markFill as Paint | null) ?? paint;
    for (const v of p.marks as number[]) {
      if (v < lo || v > hi) continue;
      ops.push(dotOp(ctx, [at(v), 0], (p.markRadius as number) * draw, dotPaint));
    }
    const out = [...ops.filter((o): o is LeafOp => o !== null), ...labels];
    return out.length === 0 ? null : out;
  },
};
