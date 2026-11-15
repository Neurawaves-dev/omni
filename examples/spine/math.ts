/**
 * Reference scene for the math pack (T10). 12 s at 720p30, four panels:
 * - The quadratic formula derived in four steps, its terms (a, b, c) morphing
 *   by id from one step to the next while the rest moves or fades.
 * - The triangle area proof as a construction that builds itself: base AB,
 *   apex C, the foot H of the height, the rectangle ABED of the same base and
 *   height with its labels; then C slides along a parallel to AB and every
 *   dependent follows, so the area stays half the rectangle.
 * - A function plot, y = x^3/4 - x, drawn on, with a tangent sweeping along it.
 * - An implicit curve, the folium x^3 + y^3 = 3axy, traced by marching
 *   squares, drawn on and then deformed as a grows.
 *
 * Browser-safe (the parity page imports it). Render:
 *   pnpm omni render examples/spine/math.ts -o out/math.mp4
 */
import { composition, group, rect, tween } from '@omni/core';
import { axes, geometry, grid, implicitCurve, plotFunction, tex, texSteps } from '@omni/math';

const INK = '#e5e7eb';
const A = '#f97316';
const B = '#22d3ee';
const C = '#a3e635';
const ACCENT = '#f472b6';
const COLORS = { a: A, b: B, c: C };

/** The derivation, step by step. Terms a, b and c keep their ids, so they morph into their new places. */
export const QUADRATIC_STEPS = [
  '{{a: a}}x^2 + {{b: b}}x + {{c: c}} = 0',
  'x^2 + \\frac{{{b: b}}}{{{a: a}}}x = -\\frac{{{c: c}}}{{{a: a}}}',
  '\\left(x + \\frac{{{b: b}}}{2{{a: a}}}\\right)^2 = \\frac{{{b: b}}^2 - 4{{a: a}}{{c: c}}}{4{{a: a}}^2}',
  'x + \\frac{{{b: b}}}{2{{a: a}}} = \\pm\\frac{\\sqrt{{{b: b}}^2 - 4{{a: a}}{{c: c}}}}{2{{a: a}}}',
  'x = \\frac{-{{b: b}} \\pm \\sqrt{{{b: b}}^2 - 4{{a: a}}{{c: c}}}}{2{{a: a}}}',
];

const STEP_NOTES = [
  '\\text{start}',
  '\\text{divide by } a',
  '\\text{complete the square}',
  '\\text{take the square root}',
  '\\text{solve for } x',
];

const derivation = group({
  id: 'derivation',
  children: [
    tex({
      id: 'quadratic',
      x: 320,
      y: 150,
      size: 40,
      fill: INK,
      colors: COLORS,
      opacity: tween(0, 1, { start: 0, duration: 0.5 }),
      tex: texSteps(QUADRATIC_STEPS, { start: 1, hold: 1.2, morph: 1.1 }),
    }),
    tex({
      id: 'step-note',
      x: 320,
      y: 60,
      size: 26,
      fill: '#94a3b8',
      tex: texSteps(STEP_NOTES, { start: 1, hold: 1.2, morph: 1.1 }),
      opacity: tween(0, 1, { start: 0, duration: 0.5 }),
    }),
  ],
});

/** Base AB, apex C on a line parallel to AB, foot H, and the rectangle ABED of the same base and height. */
const triangle = geometry({
  id: 'triangle',
  stroke: INK,
  labelFill: INK,
  strokeWidth: 3,
  labelSize: 30,
  extent: [0, 360, 640, 720],
  values: tween({ cx: 250 }, { cx: 385 }, { start: 7.5, duration: 3, easing: 'cubic-in-out' }),
  build: tween(0, 11, { start: 0.8, duration: 6, easing: 'linear' }),
  elements: [
    { id: 'A', kind: 'point', at: [110, 640], label: 'A' },
    { id: 'B', kind: 'point', at: [430, 640], label: 'B' },
    { id: 'C', kind: 'point', at: ['cx', 460], label: 'C', stroke: ACCENT },
    { id: 'AB', kind: 'segment', from: 'A', to: 'B', label: 'b', labelColor: B, stroke: B, width: 4 },
    { id: 'tri', kind: 'polygon', points: ['A', 'B', 'C'], fill: '#22d3ee33' },
    { id: 'H', kind: 'foot', from: 'C', to: 'AB', label: 'H' },
    { id: 'CH', kind: 'segment', from: 'C', to: 'H', dash: [10, 7], stroke: A, label: 'h', labelColor: A },
    { id: 'right', kind: 'angle', at: 'H', from: 'B', to: 'C', radius: 26 },
    { id: 'D', kind: 'point', at: [110, 460], label: 'D', step: 8 },
    { id: 'E', kind: 'point', at: [430, 460], label: 'E', step: 8 },
    { id: 'rect', kind: 'polygon', points: ['A', 'B', 'E', 'D'], dash: [6, 6], stroke: '#94a3b8', width: 2, step: 9 },
  ],
});

const areaFormula = tex({
  id: 'area',
  x: 520,
  y: 395,
  size: 34,
  fill: INK,
  colors: { b: B, h: A },
  tex: '\\text{Area} = \\tfrac{1}{2}\\,{{b: b}}\\,{{h: h}}',
  opacity: tween(0, 1, { start: 7, duration: 0.6 }),
});

const PLOT = {
  x: 960,
  y: 180,
  width: 560,
  height: 300,
  xRange: [-3, 3] as [number, number],
  yRange: [-2, 2] as [number, number],
};

const functionPanel = group({
  id: 'function-panel',
  children: [
    grid({ ...PLOT, xStep: 1, yStep: 1, stroke: '#ffffff1f', draw: tween(0, 1, { start: 0.3, duration: 1 }) }),
    axes({
      ...PLOT,
      xStep: 1,
      yStep: 1,
      stroke: INK,
      labelFill: '#cbd5e1',
      labelSize: 20,
      xLabel: 'x',
      yLabel: 'y',
      draw: tween(0, 1, { start: 0.3, duration: 1 }),
    }),
    plotFunction({
      ...PLOT,
      id: 'cubic',
      fn: 'x^3/4 - x',
      stroke: B,
      strokeWidth: 4,
      draw: tween(0, 1, { start: 1.2, duration: 1.8, easing: 'cubic-out' }),
      tangent: tween(-2.6, 2.6, { start: 3.2, duration: 8, easing: 'sine-in-out' }),
      tangentStroke: A,
      tangentLength: 220,
      tangentDot: 7,
      opacity: 1,
    }),
    tex({
      id: 'f-label',
      x: 790,
      y: 58,
      size: 28,
      fill: B,
      tex: 'f(x) = \\tfrac{x^3}{4} - x',
      opacity: tween(0, 1, { start: 1.6, duration: 0.6 }),
    }),
  ],
});

const FOLIUM = {
  x: 960,
  y: 540,
  width: 400,
  height: 300,
  xRange: [-2.4, 2.4] as [number, number],
  yRange: [-1.8, 1.8] as [number, number],
};

const implicitPanel = group({
  id: 'implicit-panel',
  children: [
    grid({ ...FOLIUM, xStep: 0.5, yStep: 0.5, stroke: '#ffffff17', draw: tween(0, 1, { start: 1.5, duration: 1 }) }),
    axes({ ...FOLIUM, stroke: '#94a3b8', labels: false, ticks: false, draw: tween(0, 1, { start: 1.5, duration: 1 }) }),
    implicitCurve({
      ...FOLIUM,
      id: 'folium',
      fn: 'x^3 + y^3 - 3*a*x*y',
      values: tween({ a: 0.6 }, { a: 1.05 }, { start: 7, duration: 4, easing: 'sine-in-out' }),
      resolution: 160,
      stroke: C,
      strokeWidth: 4,
      draw: tween(0, 1, { start: 2.5, duration: 3, easing: 'cubic-in-out' }),
    }),
    tex({
      id: 'folium-label',
      x: 840,
      y: 690,
      size: 26,
      fill: C,
      tex: 'x^3 + y^3 = 3axy',
      opacity: tween(0, 1, { start: 3, duration: 0.6 }),
    }),
  ],
});

export default composition({
  id: 'spine-math',
  width: 1280,
  height: 720,
  fps: 30,
  duration: 12,
  children: [
    rect({ id: 'bg', x: 640, y: 360, width: 1280, height: 720, fill: '#0b1026' }),
    rect({ id: 'divider', x: 640, y: 360, width: 2, height: 680, fill: '#1e293b' }),
    derivation,
    triangle,
    areaFormula,
    functionPanel,
    implicitPanel,
  ],
});
