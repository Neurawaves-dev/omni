/**
 * Reference scene for the engine spine (T2): 10 s at 1080p30 with shapes,
 * springs, staggered motion, gradients and an image.
 *
 * Render: pnpm omni render examples/spine/shapes.ts -o out/shapes.mp4
 */
import {
  composition,
  type ExprContext,
  ellipse,
  group,
  image,
  keyframes,
  type NodeSpec,
  path,
  rect,
  spring,
  stagger,
  tween,
} from '@omni/core';

const W = 1920;
const H = 1080;

/** sha256 of assets/tile.png, which spine/make-tile.ts generates. */
export const TILE_SHA256 = 'afa1a9e97f917697283ba83d45277cd9c766bd56732e5b9d74c72b0d96f83a96';

const CARD_COLORS = ['#f97316', '#eab308', '#22c55e', '#06b6d4', '#a855f7'];
const DOT_COLORS = ['#fb7185', '#f472b6', '#c084fc', '#818cf8', '#38bdf8', '#2dd4bf', '#a3e635'];

/** A static backdrop: a diagonal gradient, a soft glow and a field of dots. */
function backdrop(): NodeSpec {
  const dots: NodeSpec[] = [];
  for (let row = 0; row < 13; row++) {
    for (let col = 0; col < 24; col++) {
      dots.push(
        ellipse({ x: 40 + col * 80, y: 40 + row * 80, width: 6, height: 6, fill: [1, 1, 1, 0.08 + (row % 3) * 0.03] }),
      );
    }
  }
  return group({
    id: 'backdrop',
    children: [
      rect({
        id: 'sky',
        x: W / 2,
        y: H / 2,
        width: W,
        height: H,
        fill: {
          type: 'linear',
          from: [-W / 2, -H / 2],
          to: [W / 2, H / 2],
          stops: [
            { offset: 0, color: '#0b1026' },
            { offset: 0.55, color: '#1b1f4b' },
            { offset: 1, color: '#3b1d5e' },
          ],
        },
      }),
      ellipse({
        id: 'glow',
        x: 1460,
        y: 300,
        width: 1100,
        height: 1100,
        fill: {
          type: 'radial',
          center: [0, 0],
          radius: 550,
          stops: [
            { offset: 0, color: 'rgba(168, 85, 247, 0.35)' },
            { offset: 1, color: 'rgba(168, 85, 247, 0)' },
          ],
        },
      }),
      group({ id: 'dots', children: dots }),
    ],
  });
}

/** An accent bar that grows in from its left end. */
function accent(): NodeSpec {
  return rect({
    id: 'accent',
    x: 550,
    y: 150,
    originX: -350,
    width: 700,
    height: 26,
    radius: 13,
    scaleX: spring(0, 1, { start: 0.2, duration: 0.8, bounce: 0.1 }),
    fill: {
      type: 'linear',
      from: [-350, 0],
      to: [350, 0],
      stops: [
        { offset: 0, color: '#f97316' },
        { offset: 1, color: '#ec4899' },
      ],
    },
  });
}

/** A row of circles that pop in one after another, then bob. */
function bubbles(): NodeSpec[] {
  return stagger(
    DOT_COLORS.map((color, i) =>
      group({
        id: `bubble-${i}`,
        x: 200 + i * 120,
        y: (ctx: ExprContext) => 320 + Math.sin(ctx.time * 2.2 + i * 0.6) * 10,
        scale: spring(0, 1, { start: 2, duration: 0.7, bounce: 0.45 }),
        children: [
          ellipse({ width: 72, height: 72, fill: color }),
          ellipse({ x: -12, y: -12, width: 20, height: 20, fill: [1, 1, 1, 0.45] }),
        ],
      }),
    ),
    0.08,
  );
}

/** Cards that spring up from below with a stagger, each with an icon and two lines. */
function cards(): NodeSpec[] {
  return stagger(
    CARD_COLORS.map((color, i) =>
      group({
        id: `card-${i}`,
        x: 190 + i * 235,
        y: spring(1000, 700, { start: 0.6, duration: 0.9, bounce: 0.25 }),
        rotation: spring(-8, 0, { start: 0.6, duration: 1.1, bounce: 0.3 }),
        opacity: tween(0, 1, { start: 0.6, duration: 0.3 }),
        children: [
          rect({ width: 200, height: 280, radius: 28, fill: color, stroke: [1, 1, 1, 0.55], strokeWidth: 4 }),
          ellipse({ x: -52, y: -86, width: 44, height: 44, fill: [1, 1, 1, 0.9] }),
          rect({ x: 0, y: 40, width: 140, height: 16, radius: 8, fill: [1, 1, 1, 0.55] }),
          rect({ x: -18, y: 76, width: 104, height: 16, radius: 8, fill: [1, 1, 1, 0.35] }),
        ],
      }),
    ),
    0.12,
  );
}

/** The image in a rounded frame that slides in, with a slow push-in and a dashed ring. */
function photo(): NodeSpec {
  return group({
    id: 'photo',
    x: spring(2300, 1580, { start: 1.2, duration: 1.0, bounce: 0.2 }),
    y: 560,
    children: [
      ellipse({
        id: 'ring',
        width: 640,
        height: 640,
        stroke: [1, 1, 1, 0.35],
        strokeWidth: 3,
        dash: [18, 12],
        dashOffset: tween(0, -600, { duration: 10, easing: 'linear' }),
      }),
      group({
        id: 'frame',
        clip: { shape: 'rect', x: -260, y: -260, width: 520, height: 520, radius: 40 },
        children: [
          image({
            id: 'tile',
            asset: 'tile',
            width: 560,
            height: 560,
            scale: tween(1, 1.12, { start: 2.5, duration: 7, easing: 'sine-in-out' }),
          }),
        ],
      }),
      rect({ width: 520, height: 520, radius: 40, stroke: [1, 1, 1, 0.6], strokeWidth: 4 }),
    ],
  });
}

/** A star with a conic gradient that turns through the whole scene. */
function star(): NodeSpec {
  const points: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 70 : 30;
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    points.push(`${(Math.cos(a) * r).toFixed(3)} ${(Math.sin(a) * r).toFixed(3)}`);
  }
  return path({
    id: 'star',
    x: 1790,
    y: 150,
    d: `M${points.join(' L')} Z`,
    rotation: tween(0, 360, { duration: 10, easing: 'linear' }),
    scale: spring(0, 1, { start: 1.6, duration: 0.8, bounce: 0.5 }),
    fill: {
      type: 'conic',
      center: [0, 0],
      angle: 0,
      stops: [
        { offset: 0, color: '#fde047' },
        { offset: 0.5, color: '#fb923c' },
        { offset: 1, color: '#fde047' },
      ],
    },
    stroke: '#fff7ed',
    strokeWidth: 3,
    strokeJoin: 'round',
  });
}

/** A wave drawn on with a trim, plus a dashed echo. */
function waves(): NodeSpec[] {
  const d = 'M0 960 C 240 890, 480 1030, 720 960 S 1200 890, 1440 960 S 1800 1030, 1920 960';
  return [
    path({
      id: 'wave',
      d,
      stroke: '#38bdf8',
      strokeWidth: 6,
      strokeCap: 'round',
      trimEnd: tween(0, 1, { start: 3, duration: 1.6, easing: 'cubic-in-out' }),
    }),
    path({
      id: 'wave-echo',
      d,
      y: 40,
      stroke: [0.22, 0.74, 0.97, 0.4],
      strokeWidth: 3,
      dash: [10, 14],
      trimStart: keyframes([
        [3.4, 1],
        [5.2, 0, 'cubic-out'],
      ]),
    }),
  ];
}

export default composition({
  id: 'spine-shapes',
  width: W,
  height: H,
  fps: 30,
  duration: 10,
  seed: 2,
  assets: { tile: { kind: 'image', src: 'assets/tile.png', width: 512, height: 512, sha256: TILE_SHA256 } },
  children: [backdrop(), accent(), ...bubbles(), ...cards(), photo(), star(), ...waves()],
});
