import { composition, type NodeSpec, type PathOp, prepare } from '@omni/core';
import { parsePath } from '@omni/vector';
import { describe, expect, it } from 'vitest';
import { axes, implicitCurve, numberLine, parametric, plotFunction, vectorField } from '../api.ts';
import '../index.ts';
import { functionNode } from './curves.ts';
import { niceStep, ticks, tickTex } from './frame.ts';
import { marchingSquares } from './implicit.ts';
import { clipPolyline, sampleCurve } from './sample.ts';

const defaults = Object.fromEntries(Object.entries(functionNode.props).map(([k, d]) => [k, d.default]));
type Frame = { xRange: [number, number]; yRange: [number, number]; width: number; height: number };
const FRAME: Frame = { xRange: [-2 * Math.PI, 2 * Math.PI], yRange: [-4, 4], width: 800, height: 480 };

/** Sample y = fn(x) through the plot.function node's own sampler. */
async function sampled(fn: string, frame = FRAME) {
  const { sampleFunctionPlot } = await import('./curves.ts');
  return sampleFunctionPlot({ ...defaults, ...frame, fn });
}

/** Data x of a local pixel x. */
const dataX = (px: number, frame = FRAME) =>
  frame.xRange[0] + ((px + frame.width / 2) / frame.width) * (frame.xRange[1] - frame.xRange[0]);

describe('adaptive sampling with discontinuity detection', () => {
  it('finds the four poles of tan(x) on [-2pi, 2pi] and draws no line through them', async () => {
    const s = await sampled('tan(x)');
    const poles = [-1.5, -0.5, 0.5, 1.5].map((k) => k * Math.PI);
    expect(s.breaks).toHaveLength(4);
    s.breaks.forEach((b, i) => {
      expect(Math.abs(b - (poles[i] as number))).toBeLessThan(1e-9);
    });
    expect(s.pieces).toHaveLength(5);
    for (const piece of s.pieces) {
      const xs = piece.map((p) => dataX(p[0]));
      const lo = Math.min(...xs);
      const hi = Math.max(...xs);
      for (const pole of poles) expect(lo < pole && hi > pole, `a piece spans the pole at ${pole}`).toBe(false);
      // Every chord is short: nothing jumps from the top of the box to the bottom.
      for (let i = 1; i < piece.length; i++) {
        const a = piece[i - 1] as [number, number];
        const b = piece[i] as [number, number];
        expect(Math.abs(b[1] - a[1])).toBeLessThan(40);
      }
    }
    // The pieces next to each pole run out to the edge of the box, so the asymptote reads as one.
    const inner = s.pieces.slice(1, 4);
    for (const piece of inner) {
      const ys = piece.map((p) => p[1]);
      expect(Math.min(...ys)).toBeLessThanOrEqual(-240 + 1e-6 - 6);
      expect(Math.max(...ys)).toBeGreaterThanOrEqual(240 - 1e-6 + 6);
    }
  });

  it('finds the pole of 1/x at 0 and splits the curve there', async () => {
    const frame: Frame = { xRange: [-3, 3], yRange: [-3, 3], width: 600, height: 600 };
    const s = await sampled('1/x', frame);
    expect(s.breaks).toHaveLength(1);
    expect(Math.abs(s.breaks[0] as number)).toBeLessThan(1e-9);
    expect(s.pieces).toHaveLength(2);
    const [left, right] = s.pieces as [[number, number][], [number, number][]];
    expect(Math.max(...left.map((p) => dataX(p[0], frame)))).toBeLessThan(0);
    expect(Math.min(...right.map((p) => dataX(p[0], frame)))).toBeGreaterThan(0);
  });

  it('keeps steep continuous curves whole and breaks at jumps and undefined stretches', async () => {
    expect((await sampled('atan(1000x)')).breaks).toEqual([]);
    expect((await sampled('atan(1000x)')).pieces).toHaveLength(1);
    const floor = await sampled('floor(x)', { xRange: [-2.5, 2.5], yRange: [-4, 4], width: 500, height: 400 });
    expect(floor.breaks.map((b) => Math.round(b * 1e6) / 1e6 + 0)).toEqual([-2, -1, 0, 1, 2]);
    const root = await sampled('sqrt(x)', { xRange: [-2, 2], yRange: [-2, 2], width: 400, height: 400 });
    expect(root.pieces).toHaveLength(1);
    expect(
      Math.min(
        ...(root.pieces[0] ?? []).map((p) =>
          dataX(p[0], { xRange: [-2, 2], yRange: [-2, 2], width: 400, height: 400 }),
        ),
      ),
    ).toBeLessThan(1e-3);
  });

  it('refines where curvature is high, within the tolerance', () => {
    const s = sampleCurve((t) => [t * 100, 100 * Math.sin(t * 6)], 0, Math.PI, { samples: 8, tolerance: 0.25 });
    expect(s.pieces).toHaveLength(1);
    const pts = s.pieces[0] as [number, number][];
    // The midpoint of every chord is within the tolerance of the curve.
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1] as [number, number];
      const b = pts[i] as [number, number];
      const t = (a[0] + b[0]) / 200;
      expect(Math.abs((a[1] + b[1]) / 2 - 100 * Math.sin(t * 6))).toBeLessThan(0.3);
    }
    expect(pts.length).toBeGreaterThan(40);
  });

  it('cuts polylines to the box at its edges', () => {
    const cut = clipPolyline(
      [
        [-5, 0],
        [5, 0],
        [5, 20],
        [5, 1],
        [8, 1],
      ],
      [0, -1, 10, 10],
    );
    expect(cut).toEqual([
      [
        [0, 0],
        [5, 0],
        [5, 10],
      ],
      [
        [5, 10],
        [5, 1],
        [8, 1],
      ],
    ]);
  });
});

describe('implicit curves by marching squares', () => {
  it('traces a circle as one closed loop on the curve', () => {
    const r = marchingSquares((x, y) => x * x + y * y - 100 * 100, [-150, -150, 150, 150], { resolution: 60 });
    expect(r.lines).toHaveLength(1);
    expect(r.closed).toEqual([true]);
    for (const [x, y] of r.lines[0] as [number, number][]) expect(Math.abs(Math.hypot(x, y) - 100)).toBeLessThan(0.6);
  });

  it('separates two circles and keeps the open branches of a hyperbola open', () => {
    const two = marchingSquares(
      (x, y) => Math.min(Math.hypot(x + 60, y) - 40, Math.hypot(x - 60, y) - 40),
      [-150, -100, 150, 100],
      { resolution: 80 },
    );
    expect(two.lines).toHaveLength(2);
    expect(two.closed).toEqual([true, true]);
    const hyperbola = marchingSquares((x, y) => x * y - 400, [-100, -100, 100, 100], { resolution: 50 });
    expect(hyperbola.lines).toHaveLength(2);
    expect(hyperbola.closed).toEqual([false, false]);
  });
});

describe('plot nodes', () => {
  const frame = {
    x: 400,
    y: 300,
    width: 600,
    height: 400,
    xRange: [-3, 3] as [number, number],
    yRange: [-2, 2] as [number, number],
  };
  const scene = (...children: NodeSpec[]) =>
    composition({ id: 'p', width: 800, height: 600, fps: 10, duration: 1, children });

  it('picks round tick steps and labels them', () => {
    expect(niceStep(10)).toBe(1);
    expect(niceStep(6)).toBe(1);
    expect(niceStep(100)).toBe(10);
    expect(niceStep(0.8)).toBe(0.1);
    expect(niceStep(16)).toBe(2);
    expect(ticks(-3, 3, 1)).toEqual([-3, -2, -1, 0, 1, 2, 3]);
    expect(tickTex(0.30000000000000004, 0.1)).toBe('0.3');
    expect(tickTex(-1e-17, 0.5)).toBe('0');
  });

  it('draws axes with ticks and labels, a function with a tangent, and the other plots', () => {
    const ir = scene(
      axes({ id: 'ax', ...frame, xLabel: 'x' }),
      plotFunction({ id: 'fn', ...frame, fn: 'x^2 - 1', tangent: 1, tangentLength: 100 }),
      parametric({ id: 'par', ...frame, xt: '2cos(t)', yt: 'sin(t)' }),
      implicitCurve({ id: 'imp', ...frame, fn: 'x^2 + y^2 - 1' }),
      vectorField({ id: 'field', ...frame, fx: '-y', fy: 'x', spacing: 100 }),
      numberLine({ id: 'line', x: 400, y: 50, range: [0, 4], marks: [2] }),
    );
    const ops = prepare(ir).evaluate(0).ops;
    const byNode = (id: string) => ops.filter((o) => o.id === id);
    expect(byNode('ax').length).toBeGreaterThan(8);
    const fn = byNode('fn');
    expect(fn.map((o) => o.op)).toEqual(['path', 'path', 'ellipse']);
    // The tangent at x = 1 has slope 2: from the touch point (1, 0), one end is up and right in data space.
    const tangent = parsePath((fn[1] as PathOp).d)[0]?.segs[0] as number[];
    const slope =
      -((tangent[7] as number) - (tangent[1] as number)) / ((tangent[6] as number) - (tangent[0] as number));
    expect(slope * (100 / 100)).toBeCloseTo(2, 3);
    expect(byNode('par')).toHaveLength(1);
    expect(byNode('imp')).toHaveLength(1);
    expect(byNode('field').map((o) => o.op)).toEqual(['path', 'path']);
    expect(byNode('line').some((o) => o.op === 'ellipse')).toBe(true);
  });

  it('draws on: draw sets the stroke trim of the whole curve', () => {
    const ir = scene(plotFunction({ ...frame, fn: 'sin(x)', draw: 0.4 }));
    const op = prepare(ir).evaluate(0).ops[0] as PathOp;
    expect(op.stroke?.trim).toEqual({ start: 0, end: 0.4, offset: 0 });
  });

  it('reports empty ranges and bad expressions', () => {
    const bad = (child: ReturnType<typeof axes>) => {
      try {
        prepare(scene(child)).evaluate(0);
      } catch (error) {
        return (error as { code?: string }).code;
      }
      return undefined;
    };
    expect(bad(axes({ xRange: [1, 1] }))).toBe('OMNI_MATH_BAD_PLOT');
    expect(bad(plotFunction({ fn: 'sin(' }))).toBe('OMNI_MATH_BAD_EXPR');
    expect(bad(plotFunction({ fn: 'a * x' }))).toBe('OMNI_MATH_BAD_EXPR');
    expect(bad(plotFunction({ fn: 'a * x', values: { a: 2 } }))).toBeUndefined();
    expect(bad(numberLine({ range: [2, 1] }))).toBe('OMNI_MATH_BAD_PLOT');
  });
});
