/**
 * The coordinate frame every plot node shares: data ranges mapped onto a
 * width x height box centered on the node's origin, y pointing up. Give axes,
 * grids and curves the same frame props (and the same position) and they line
 * up.
 */
import { NON_NEGATIVE, type PropDef } from '@omni/core';
import { mathError } from '../errors.ts';

export type Vec = [number, number];

export const FRAME_PROPS: Record<string, PropDef> = {
  xRange: { type: { kind: 'numbers' }, default: [-5, 5], doc: '[min, max] of x shown across the width.' },
  yRange: { type: { kind: 'numbers' }, default: [-3, 3], doc: '[min, max] of y shown up the height.' },
  width: { type: NON_NEGATIVE, default: 800, doc: 'Plot box width in pixels, centered on the origin.' },
  height: { type: NON_NEGATIVE, default: 480 },
};

export type Frame = {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  width: number;
  height: number;
  /** Data to local pixels. */
  toLocal(x: number, y: number): Vec;
  /** Local pixels to data. */
  toData(px: number, py: number): Vec;
};

export function frameOf(props: Readonly<Record<string, unknown>>, id: string): Frame {
  const [x0 = Number.NaN, x1 = Number.NaN] = props.xRange as number[];
  const [y0 = Number.NaN, y1 = Number.NaN] = props.yRange as number[];
  const width = props.width as number;
  const height = props.height as number;
  if (!(x1 > x0) || !(y1 > y0) || !(width > 0) || !(height > 0)) {
    throw mathError(
      'OMNI_MATH_BAD_PLOT',
      `Plot "${id}" needs xRange and yRange with min < max and a positive size, got x ${JSON.stringify(props.xRange)}, y ${JSON.stringify(props.yRange)}, ${width}x${height}.`,
      { path: `nodes.${id}.props` },
    );
  }
  const sx = width / (x1 - x0);
  const sy = height / (y1 - y0);
  return {
    x0,
    x1,
    y0,
    y1,
    width,
    height,
    toLocal: (x, y) => [(x - x0) * sx - width / 2, height / 2 - (y - y0) * sy],
    toData: (px, py) => [x0 + (px + width / 2) / sx, y0 + (height / 2 - py) / sy],
  };
}

/** A tick step that gives about `target` intervals over the span: 1, 2 or 5 times a power of ten. */
export function niceStep(span: number, target = 8): number {
  const raw = span / target;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

/** The multiples of `step` inside [lo, hi], computed from integers so they never drift. */
export function ticks(lo: number, hi: number, step: number): number[] {
  if (!(step > 0)) return [];
  const first = Math.ceil(lo / step - 1e-9);
  const last = Math.floor(hi / step + 1e-9);
  const out: number[] = [];
  for (let k = first; k <= last && out.length < 1000; k++) out.push(k * step);
  return out;
}

/** A tick value as TeX, with as many decimals as the step needs. */
export function tickTex(v: number, step: number): string {
  const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const text = Math.abs(v) < step * 1e-9 ? '0' : v.toFixed(Math.min(decimals, 6));
  return text;
}

const f = (v: number): string => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};

/** Polylines as path data. */
export function polylinesPath(lines: readonly (readonly Vec[])[], closed = false): string {
  let d = '';
  for (const line of lines) {
    if (line.length < 2) continue;
    line.forEach((p, i) => {
      d += `${i === 0 ? 'M' : 'L'}${f(p[0])} ${f(p[1])}`;
    });
    if (closed) d += 'Z';
  }
  return d;
}
