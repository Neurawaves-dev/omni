/**
 * s4b-themes: one scene under six themes in the studio, the playhead and play state kept across each switch. The
 * footage is the studio's theme gallery scene captured after each switch (examples/demo/capture/studio.ts); the
 * list on the right lights the theme that is on the canvas.
 */
import { composition, keyframes, type NodeSpec, rect, tween } from '@omni/core';
import { column, row } from '@omni/layout';
import '@omni/themes';
import { text } from '@omni/text';
import {
  captionBar,
  FPS,
  FRAME,
  footageLayers,
  footageWindow,
  ground,
  H,
  holdShots,
  labelled,
  look,
  ring,
  type Shot,
  unit,
  W,
  WINDOW,
  wipe,
} from '../kit.ts';

const u = await unit('s4b-themes');
const L = look('clay');
const CLIP = 'studio-themes';
const THEMES = ['clay', 'noir', 'terminal', 'chalk', 'swiss', 'blueprint'] as const;
const START = 0.5;
const EACH = 1.3;

const shots: Shot[] = THEMES.flatMap((theme, i) =>
  holdShots(CLIP, labelled(CLIP, theme), { start: START + i * EACH, hold: EACH / 5 }),
);
const footage = footageLayers('themes', CLIP, shots, { blendUnder: 0.3 });
const enter = L.easing('enter');

/** A list row for each theme: dim, then lit while its footage is on the canvas. */
const rows: NodeSpec[] = THEMES.map((theme, i) => {
  const on = START + i * EACH;
  const off = on + EACH;
  const colors = (a: string, b: string) =>
    keyframes([
      [0, a],
      [on, a],
      [on + 0.15, b, enter],
      [off, b],
      [off + 0.15, a, enter],
    ]);
  return row({
    id: `theme-${theme}`,
    gap: 16,
    padding: [10, 24, 10, 18],
    align: 'center',
    radius: 999,
    fill: colors(L.color('bg'), L.color('accent')),
    stroke: L.color('grid'),
    strokeWidth: 2,
    opacity: tween(0, 1, { start: 0.4 + i * 0.08, duration: 0.3, easing: enter }),
    children: [
      rect({
        id: `theme-${theme}-dot`,
        width: 12,
        height: 12,
        radius: 6,
        fill: colors(L.color('accent'), L.color('bg')),
      }),
      text({
        id: `theme-${theme}-name`,
        text: theme,
        style: 'title',
        size: 34,
        fill: colors(L.color('ink'), L.color('bg')),
      }),
    ],
  });
});

export default composition({
  id: 'demo-s4b-themes',
  width: W,
  height: H,
  fps: FPS,
  duration: u.duration,
  seed: 35,
  theme: { id: 'clay' },
  anchors: u.anchors,
  assets: footage.assets,
  children: [
    ground(L),
    ...footageWindow(L, footage.nodes, 0.05),
    ring(L, 'ring-theme', { left: 960, top: 100, width: 176, height: 42 }, u.cue('themes', 0.6), u.cue('themes', 2.6)),
    column({
      id: 'side',
      x: 1632,
      y: WINDOW.y,
      width: 456,
      height: FRAME.height,
      gap: 14,
      align: 'start',
      justify: 'start',
      children: [
        row({
          id: 'kicker',
          gap: 12,
          align: 'center',
          opacity: tween(0, 1, { start: 0.3, duration: 0.4, easing: enter }),
          children: [
            rect({ id: 'kicker-mark', width: 14, height: 14, fill: L.color('accent') }),
            text({
              id: 'kicker-label',
              text: 'ONE SCENE, ANY LOOK',
              style: 'label',
              size: 24,
              fill: L.color('accent'),
            }),
          ],
        }),
        text({
          id: 'headline',
          text: 'Switch the theme, keep the playhead',
          style: 'headline',
          size: 56,
          width: 456,
          anchorX: 0,
          fill: L.color('ink'),
          opacity: tween(0, 1, { start: 0.4, duration: 0.4, easing: enter }),
        }),
        ...rows,
      ],
    }),
    captionBar(u),
    wipe(L.color('accent'), enter),
  ],
});
