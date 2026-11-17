/**
 * The theme's texture as nodes. `themeBackdrop` is the first child of a scene:
 * the bg color, with the paper texture on it. `themeOverlay` is the last: a
 * scanline pattern and film grain over everything. Both read the active
 * theme's `color.bg` and `texture.*` tokens when each frame is evaluated, so
 * they draw nothing without a theme (the backdrop is then black).
 */
import { type ExprContext, expr, group, type NodeSpec, path, rect } from '@omni/core';
import { adjust } from '@omni/vector';
import { token } from './token.ts';

export type BackdropInput = {
  /** Canvas size in pixels: the nodes cover it from the top-left corner. */
  width: number;
  height: number;
  id?: string;
};

const amount = (ctx: ExprContext, key: string): number => {
  const v = ctx.theme[key];
  return typeof v === 'number' ? v : 0;
};

const hex2 = (a: number): string =>
  Math.round(Math.min(1, Math.max(0, a)) * 255)
    .toString(16)
    .padStart(2, '0');

/** The bg color over the whole canvas, with the theme's paper texture (large, soft grain) on it. */
export function themeBackdrop(input: BackdropInput): NodeSpec {
  const id = input.id ?? 'theme-backdrop';
  return group({
    id,
    children: [
      rect({
        id: `${id}-bg`,
        x: input.width / 2,
        y: input.height / 2,
        width: input.width,
        height: input.height,
        radius: 0,
        stroke: null,
        fill: token('color.bg', '#000000'),
      }),
      adjust('grain', {
        id: `${id}-paper`,
        amount: expr((ctx) => amount(ctx, 'texture.paper') * 0.08),
        size: 3,
        phase: 0,
        visible: expr((ctx) => amount(ctx, 'texture.paper') > 0),
      }),
    ],
  });
}

/** Scanlines (the bg color, every 4 px) and film grain over everything below, as the theme's texture asks. */
export function themeOverlay(input: BackdropInput): NodeSpec {
  const id = input.id ?? 'theme-overlay';
  let lines = '';
  for (let y = 2; y < input.height; y += 4) lines += `M0 ${y}H${input.width}`;
  return group({
    id,
    children: [
      path({
        id: `${id}-scanlines`,
        d: lines,
        fill: null,
        stroke: expr(
          (ctx) => `${String(ctx.theme['color.bg'] ?? '#000000')}${hex2(amount(ctx, 'texture.scanlines') * 0.9)}`,
        ),
        strokeWidth: 1.5,
        strokeCap: 'butt',
        dash: [],
        visible: expr((ctx) => amount(ctx, 'texture.scanlines') > 0),
      }),
      adjust('grain', {
        id: `${id}-grain`,
        amount: expr((ctx) => amount(ctx, 'texture.grain') * 0.3),
        size: 1.5,
        phase: expr((ctx) => ctx.frame),
        visible: expr((ctx) => amount(ctx, 'texture.grain') > 0),
      }),
    ],
  });
}
