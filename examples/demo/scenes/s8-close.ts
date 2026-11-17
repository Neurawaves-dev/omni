/**
 * s8-close: the wordmark, the license, the company, and the three commands that get a judge to a first render. The
 * mark is drawn here from a rounded square and a ring; nothing is imported.
 */
import { composition, group, keyframes, path, rect, tween } from '@omni/core';
import '@omni/themes';
import { text } from '@omni/text';
import { captionBar, FPS, ground, H, look, unit, W, wipe } from '../kit.ts';

const u = await unit('s8-close');
const L = look('clay');
const enter = L.easing('enter');
const move = L.easing('move');
const name = u.cueSeconds('name');
const tTry = u.cueSeconds('try');

const LINES = ['pnpm install', 'omni doctor', 'omni render examples/gallery/data-story/scene.ts -o data-story.mp4'];
const PANEL = { x: W / 2, y: 770, w: 1300, h: 250 };
const LEFT = PANEL.x - PANEL.w / 2 + 48;
const ADV = 16.8;
const lineY = (i: number) => PANEL.y - PANEL.h / 2 + 62 + i * 62;
const typeStart = (i: number) => tTry + 0.2 + i * 1.5;
const typed = (i: number) => {
  const chars = [...(LINES[i] as string)];
  const dur = Math.min(1.3, chars.length * 0.045);
  return keyframes(
    chars.map(
      (_, k) => [typeStart(i) + ((k + 1) / chars.length) * dur, chars.slice(0, k + 1).join('')] as [number, string],
    ),
  );
};

/** The mark: a terracotta rounded square with a ring that is almost closed. */
const mark = group({
  id: 'mark',
  x: W / 2,
  y: 250,
  scale: tween(0.7, 1, { start: name, duration: 0.6, easing: move }),
  opacity: tween(0, 1, { start: name, duration: 0.4, easing: enter }),
  children: [
    rect({ id: 'mark-square', width: 150, height: 150, radius: 36, fill: L.color('accent') }),
    path({
      id: 'mark-ring',
      d: 'M 0 -34 A 34 34 0 1 1 -34 0',
      stroke: L.color('bg'),
      strokeWidth: 16,
      strokeCap: 'round',
      fill: null,
      trimEnd: tween(0, 1, { start: name + 0.15, duration: 0.7, easing: enter }),
    }),
  ],
});

export default composition({
  id: 'demo-s8-close',
  width: W,
  height: H,
  fps: FPS,
  duration: u.duration,
  seed: 35,
  theme: { id: 'clay' },
  anchors: u.anchors,
  children: [
    ground(L),
    mark,
    text({
      id: 'wordmark',
      text: 'Omni',
      style: 'display',
      size: 200,
      fill: L.color('ink'),
      x: W / 2,
      y: 440,
      kinetic: { by: 'grapheme', from: { opacity: 0, y: 40 }, stagger: 0.6, easing: enter },
      progress: tween(0, 1, { start: name + 0.2, duration: 0.9, easing: 'linear' }),
    }),
    text({
      id: 'tagline',
      text: 'Motion, video and audio for coding agents. Open source, Apache-2.0, by Neurawaves.',
      style: 'title',
      size: 36,
      fill: L.color('muted'),
      x: W / 2,
      y: 560,
      opacity: tween(0, 1, { start: name + 0.9, duration: 0.5, easing: enter }),
    }),
    rect({
      id: 'panel',
      x: PANEL.x,
      y: PANEL.y,
      width: PANEL.w,
      height: PANEL.h,
      radius: 18,
      fill: L.color('surface'),
      stroke: L.color('grid'),
      strokeWidth: 2,
      opacity: tween(0, 1, { start: tTry, duration: 0.4, easing: enter }),
    }),
    ...LINES.flatMap((_line, i) => [
      text({
        id: `prompt-${i}`,
        text: '$',
        style: 'code',
        size: 28,
        fill: L.color('accent'),
        features: { liga: 0, calt: 0 },
        anchorX: 0,
        x: LEFT,
        y: lineY(i),
        window: [typeStart(i), u.duration + 1],
      }),
      text({
        id: `line-${i}`,
        text: typed(i),
        style: 'code',
        size: 28,
        fill: L.color('ink'),
        features: { liga: 0, calt: 0 },
        anchorX: 0,
        x: LEFT + 2 * ADV,
        y: lineY(i),
        window: [typeStart(i), u.duration + 1],
      }),
    ]),
    captionBar(u),
    wipe(L.color('accent'), enter),
  ],
});
