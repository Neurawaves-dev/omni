/**
 * s1-problem: why agents need an engine like this. Three things they cannot do with video code (see it, check it,
 * keep a visual on the word it belongs to) arrive on the words that say them, and the third is drawn as a timeline
 * where the visual sits 0.9 s after its word. On "Omni is built so they can" the block snaps onto the word. Swiss
 * theme: heavy Inter, one red.
 */
import { composition, ellipse, group, keyframes, type NodeSpec, path, rect, tween } from '@omni/core';
import '@omni/themes';
import { text } from '@omni/text';
import { captionBar, FPS, ground, H, look, unit, W } from '../kit.ts';

const u = await unit('s1-problem');
const L = look('swiss');
const INK = L.color('ink');
const MUTED = L.color('muted');
const RED = L.color('accent');
const enter = L.easing('enter');
const move = L.easing('move');

const tBlind = u.cueSeconds('blind');
const tUnchecked = u.cueSeconds('unchecked');
const tDrift = u.cueSeconds('drift');
const tAnswer = u.cueSeconds('answer');

const ROW_X = 120;
const ROW_Y = [400, 520, 640] as const;

/** One row: an icon drawn from paths, and the sentence. It arrives on its cue and dims on the answer. */
function row(i: number, label: string, at: number, icon: NodeSpec[]): NodeSpec {
  const y = ROW_Y[i] as number;
  return group({
    id: `row-${i}`,
    opacity: keyframes([
      [0, 0],
      [at, 0],
      [at + 0.35, 1, enter],
      [tAnswer, 1],
      [tAnswer + 0.5, 0.28, enter],
    ]),
    children: [
      group({ id: `row-${i}-icon`, x: ROW_X + 56, y, children: icon }),
      text({
        id: `row-${i}-text`,
        text: label,
        style: 'display',
        size: 72,
        weight: 800,
        fill: INK,
        anchorX: 0,
        x: ROW_X + 150,
        y,
      }),
    ],
  });
}

const slash = (id: string) =>
  path({ id, d: 'M -34 30 L 34 -30', stroke: RED, strokeWidth: 9, strokeCap: 'round', fill: null });

const eye = [
  path({
    id: 'eye',
    d: 'M -40 0 Q 0 -34 40 0 Q 0 34 -40 0 Z',
    stroke: INK,
    strokeWidth: 7,
    strokeJoin: 'round',
    fill: null,
  }),
  ellipse({ id: 'pupil', width: 22, height: 22, fill: INK }),
  slash('eye-slash'),
];
const checkbox = [
  rect({ id: 'box', width: 64, height: 64, stroke: INK, strokeWidth: 7 }),
  path({
    id: 'tick',
    d: 'M -16 2 L -4 16 L 18 -14',
    stroke: INK,
    strokeWidth: 8,
    strokeCap: 'round',
    strokeJoin: 'round',
    fill: null,
  }),
  slash('box-slash'),
];
const drift = [
  rect({ id: 'bar-a', x: -10, y: -16, width: 48, height: 14, fill: INK }),
  rect({ id: 'bar-b', x: 12, y: 16, width: 48, height: 14, fill: RED }),
];

// ---------------------------------------------------------------- the timeline of the third problem
const TL = { x: 1060, w: 720 };
const BAR = 20;
const WORD_FROM = 9;
const WORD_TO = 16;
const wordX = TL.x + WORD_FROM * BAR;
const bars: NodeSpec[] = Array.from({ length: 36 }, (_, i) => {
  const h = 16 + 62 * Math.abs(Math.sin(i * 0.9) * Math.cos(i * 0.37 + 0.5));
  const inWord = i >= WORD_FROM && i < WORD_TO;
  return rect({
    id: `voice-${i}`,
    x: TL.x + i * BAR + 7,
    y: 480,
    width: 14,
    height: h,
    fill: inWord ? INK : `${INK}4d`,
    opacity: tween(0, 1, { start: tDrift + 0.05 + i * 0.012, duration: 0.25, easing: enter }),
  });
});
const LATE = 112;
const blockW = (WORD_TO - WORD_FROM) * BAR;
const blockX = (late: number) => wordX + blockW / 2 + late;
const timeline: NodeSpec[] = [
  text({
    id: 'tl-voice',
    text: 'VOICE',
    style: 'label',
    size: 22,
    fill: MUTED,
    anchorX: 0,
    x: TL.x,
    y: 392,
    opacity: tween(0, 1, { start: tDrift, duration: 0.3, easing: enter }),
  }),
  text({
    id: 'tl-word',
    text: 'triangle',
    style: 'title',
    size: 34,
    weight: 800,
    fill: INK,
    anchorX: 0,
    x: wordX,
    y: 428,
    opacity: tween(0, 1, { start: tDrift + 0.2, duration: 0.3, easing: enter }),
  }),
  ...bars,
  path({
    id: 'tl-guide',
    d: `M ${wordX} 548 L ${wordX} 690`,
    stroke: INK,
    strokeWidth: 3,
    dash: [8, 8],
    fill: null,
    trimEnd: tween(0, 1, { start: tDrift + 0.3, duration: 0.4, easing: enter }),
  }),
  text({
    id: 'tl-visual',
    text: 'VISUAL',
    style: 'label',
    size: 22,
    fill: MUTED,
    anchorX: 0,
    x: TL.x,
    y: 590,
    opacity: tween(0, 1, { start: tDrift + 0.3, duration: 0.3, easing: enter }),
  }),
  rect({
    id: 'tl-block',
    x: keyframes([
      [0, blockX(LATE)],
      [tAnswer, blockX(LATE)],
      [tAnswer + 0.55, blockX(0), move],
    ]),
    y: 640,
    width: blockW,
    height: 56,
    fill: RED,
    opacity: tween(0, 1, { start: tDrift + 0.45, duration: 0.3, easing: enter }),
  }),
  text({
    id: 'tl-late',
    text: '+0.9 s late',
    style: 'title',
    size: 32,
    weight: 800,
    fill: RED,
    anchorX: 0,
    x: wordX + LATE,
    y: 716,
    opacity: keyframes([
      [0, 0],
      [tDrift + 0.7, 0],
      [tDrift + 1.0, 1, enter],
      [tAnswer, 1],
      [tAnswer + 0.2, 0],
    ]),
  }),
  text({
    id: 'tl-on',
    text: 'on the word',
    style: 'title',
    size: 32,
    weight: 800,
    fill: INK,
    anchorX: 0,
    x: wordX,
    y: 716,
    opacity: tween(0, 1, { start: tAnswer + 0.5, duration: 0.3, easing: enter }),
  }),
];

export default composition({
  id: 'demo-s1-problem',
  width: W,
  height: H,
  fps: FPS,
  duration: u.duration,
  seed: 35,
  theme: { id: 'swiss' },
  anchors: u.anchors,
  children: [
    ground(L),
    rect({ id: 'mark', x: ROW_X + 11, y: 84, width: 22, height: 22, fill: RED }),
    text({
      id: 'kicker',
      text: 'THE PROBLEM',
      style: 'label',
      size: 24,
      fill: MUTED,
      anchorX: 0,
      x: ROW_X + 40,
      y: 84,
      opacity: tween(0, 1, { start: 0.1, duration: 0.3, easing: enter }),
    }),
    path({
      id: 'rule',
      d: `M ${ROW_X} 124 H ${W - ROW_X}`,
      stroke: INK,
      strokeWidth: 6,
      strokeCap: 'butt',
      fill: null,
      trimEnd: tween(0, 1, { start: 0.1, duration: 0.6, easing: enter }),
    }),
    text({
      id: 'headline',
      text: 'Agents write video code.',
      style: 'display',
      size: 112,
      weight: 900,
      fill: INK,
      anchorX: 0,
      x: ROW_X - 4,
      y: 236,
      kinetic: { by: 'word', from: { opacity: 0, y: 40 }, stagger: 0.55, easing: enter },
      progress: tween(0, 1, { start: 0.25, duration: 1.2, easing: 'linear' }),
    }),
    row(0, "Can't see it.", tBlind, eye),
    row(1, "Can't check it.", tUnchecked, checkbox),
    row(2, "Can't stay on the word.", tDrift, drift),
    ...timeline,
    text({
      id: 'wordmark',
      spans: [{ text: 'Omni' }, { text: '.', fill: RED }],
      style: 'display',
      size: 200,
      weight: 900,
      fill: INK,
      anchorX: 0,
      x: ROW_X - 8,
      y: 840,
      kinetic: { by: 'grapheme', from: { opacity: 0, y: 70 }, stagger: 0.6, easing: enter },
      progress: tween(0, 1, { start: tAnswer, duration: 0.9, easing: 'linear' }),
    }),
    captionBar(u),
  ],
});
