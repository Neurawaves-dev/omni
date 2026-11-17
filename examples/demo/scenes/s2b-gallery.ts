/**
 * s2b-gallery: the eight finished pieces of the gallery as a wall. Each tile is a frame that `omni stills` drew from
 * the piece's own scene (examples/demo/capture/gallery.ts), named with its theme. They arrive one after another from
 * the word that says "eight".
 */
import { composition, group, image, rect, tween } from '@omni/core';
import '@omni/themes';
import { text } from '@omni/text';
import { PIECES } from '../capture/gallery.ts';
import { captionBar, FPS, ground, H, look, unit, W, wipe } from '../kit.ts';

const u = await unit('s2b-gallery');
const L = look('clay');
const enter = L.easing('enter');

const TILE = { w: 408, h: 230 };
const GAP = 28;
const X0 = (W - (4 * TILE.w + 3 * GAP)) / 2;
const Y0 = 232;
const ROW = 318;
const start = u.cueSeconds('wall');

const tiles = PIECES.map(([name, , theme], i) => {
  const col = i % 4;
  const row = Math.floor(i / 4);
  const cx = X0 + col * (TILE.w + GAP) + TILE.w / 2;
  const cy = Y0 + row * ROW + TILE.h / 2;
  const at = start + 0.3 + i * 0.28;
  return group({
    id: `tile-${name}`,
    x: cx,
    y: cy,
    opacity: tween(0, 1, { start: at, duration: 0.35, easing: enter }),
    scale: tween(0.94, 1, { start: at, duration: 0.45, easing: enter }),
    children: [
      rect({
        id: `${name}-ground`,
        width: TILE.w,
        height: TILE.h,
        fill: L.color('surface'),
        stroke: L.color('grid'),
        strokeWidth: 2,
      }),
      image({ id: `${name}-still`, asset: name, width: TILE.w, height: TILE.h, fit: 'contain' }),
      text({
        id: `${name}-name`,
        text: name,
        style: 'title',
        size: 26,
        fill: L.color('ink'),
        anchorX: 0,
        x: -TILE.w / 2,
        y: TILE.h / 2 + 30,
      }),
      text({
        id: `${name}-theme`,
        text: theme,
        style: 'label',
        size: 22,
        fill: L.color('accent'),
        anchorX: 1,
        x: TILE.w / 2,
        y: TILE.h / 2 + 30,
      }),
    ],
  });
});

export default composition({
  id: 'demo-s2b-gallery',
  width: W,
  height: H,
  fps: FPS,
  duration: u.duration,
  seed: 35,
  theme: { id: 'clay' },
  anchors: u.anchors,
  assets: Object.fromEntries(
    PIECES.map(([name, , , size]) => [
      name,
      { kind: 'image' as const, src: `../../../out/demo/gallery/${name}.png`, width: size[0], height: size[1] },
    ]),
  ),
  children: [
    ground(L),
    rect({ id: 'kicker-mark', x: X0 + 7, y: 112, width: 14, height: 14, fill: L.color('accent') }),
    text({
      id: 'kicker-label',
      text: 'THE GALLERY',
      style: 'label',
      size: 24,
      fill: L.color('accent'),
      anchorX: 0,
      x: X0 + 30,
      y: 112,
    }),
    text({
      id: 'headline',
      text: 'Eight pieces, eight themes, all made of code',
      style: 'headline',
      size: 64,
      fill: L.color('ink'),
      anchorX: 0,
      x: X0,
      y: 168,
      kinetic: { by: 'word', from: { opacity: 0, y: 18 }, stagger: 0.5, easing: enter },
      progress: tween(0, 1, { start: 0.3, duration: 1.1, easing: 'linear' }),
    }),
    ...tiles,
    captionBar(u),
    wipe(L.color('accent'), enter),
  ],
});
