/**
 * A test composition where every frame differs: a bar steps 2 px per frame
 * and its color encodes the frame index. It uses TS expressions, so worker
 * threads must import this module to render it.
 */
import { composition, type ExprContext, group, rect } from '@omni/core';

type Params = { width?: number; height?: number; seconds?: number };

export default function counter(params: Params = {}) {
  const width = params.width ?? 320;
  const height = params.height ?? 180;
  return composition({
    id: 'counter',
    width,
    height,
    fps: 30,
    duration: params.seconds ?? 2,
    children: [
      group({
        id: 'backdrop',
        children: [
          rect({
            x: width / 2,
            y: height / 2,
            width,
            height,
            fill: {
              type: 'linear',
              from: [-width / 2, 0],
              to: [width / 2, 0],
              stops: [
                { offset: 0, color: '#0b1020' },
                { offset: 1, color: '#312e81' },
              ],
            },
          }),
        ],
      }),
      rect({
        id: 'bar',
        x: (ctx: ExprContext) => 10 + ctx.frame * 2,
        y: height / 2,
        width: 12,
        height: height * 0.6,
        fill: (ctx: ExprContext) => [(ctx.frame % 16) / 15, (Math.floor(ctx.frame / 16) % 16) / 15, 0.5, 1],
      }),
    ],
  });
}
