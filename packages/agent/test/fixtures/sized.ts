import { composition, ellipse, rect } from '@omni/core';

type Params = { width?: number; height?: number; fps?: number };

/** A composition that lays itself out for the size it is given (--preset passes it). */
export default function sized(params: Params = {}) {
  const width = params.width ?? 320;
  const height = params.height ?? 180;
  const short = Math.min(width, height);
  return composition({
    id: 'sized',
    width,
    height,
    fps: params.fps ?? 30,
    duration: 0.5,
    children: [
      rect({ x: width / 2, y: height / 2, width, height, fill: '#111827' }),
      ellipse({ x: width / 2, y: height / 2, width: short / 2, height: short / 2, fill: '#38bdf8' }),
    ],
  });
}
