import { composition, rect, spring } from '@omni/core';

/** A fixed-size 16:9 composition: one card springing up. */
export default composition({
  id: 'card',
  width: 320,
  height: 180,
  fps: 30,
  duration: 1,
  children: [
    rect({ x: 160, y: 90, width: 320, height: 180, fill: '#0f172a' }),
    rect({
      x: 160,
      y: spring(220, 90, { duration: 0.6, bounce: 0.3 }),
      width: 120,
      height: 80,
      radius: 12,
      fill: '#f97316',
    }),
  ],
});

/** A named export, for --export. */
export const square = composition({
  id: 'square',
  width: 200,
  height: 200,
  fps: 30,
  duration: 0.5,
  children: [rect({ x: 100, y: 100, width: 80, height: 80, fill: '#22c55e' })],
});
