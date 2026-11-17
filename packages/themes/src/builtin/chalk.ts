import { defineTheme } from '../define.ts';

/** A classroom blackboard: handwritten Caveat, chalk colors on slate green, thick rounded strokes and a springy overshoot. */
export const chalk = defineTheme(
  {
    id: 'chalk',
    name: 'Chalk',
    description:
      'A chalkboard lesson: handwritten Caveat in chalk white, yellow and blue on slate green, thick rounded strokes, chalk dust and a small overshoot.',
    mode: 'dark',
    colors: {
      bg: { oklch: [0.31, 0.04, 165] },
      surface: { oklch: [0.36, 0.045, 165] },
      ink: { oklch: [0.96, 0.012, 100] },
      muted: { oklch: [0.84, 0.03, 130] },
      accent: { oklch: [0.9, 0.15, 98] },
      accent2: { oklch: [0.84, 0.09, 225] },
      positive: { oklch: [0.86, 0.15, 148] },
      caution: { oklch: [0.85, 0.13, 60] },
      negative: { oklch: [0.8, 0.13, 25] },
      grid: { oklch: [0.45, 0.035, 165] },
    },
    type: {
      families: { display: 'Caveat', body: 'Caveat', mono: 'JetBrains Mono', math: 'STIX Two Math' },
      labelFamily: 'body',
      scale: { display: 132, headline: 88, title: 64, body: 46, caption: 36, label: 30, code: 28 },
      weights: { display: 700, headline: 700, title: 600, body: 500, strong: 700 },
      tracking: { display: 0, headline: 0, title: 0, body: 0.005, label: 0.02 },
      lineHeight: { display: 1.05, body: 1.25 },
      quote: { family: 'body', italic: false },
    },
    shape: {
      radius: { sm: 10, md: 20, lg: 40 },
      stroke: { thin: 3, regular: 5, bold: 9 },
      corner: 'round',
      dash: [],
    },
    texture: { grain: 0.45 },
    motion: {
      easing: {
        enter: { name: 'back-out', overshoot: 1.2 },
        exit: 'quad-in',
        move: 'sine-in-out',
        emphasis: { name: 'back-out', overshoot: 1.7 },
      },
      spring: {
        gentle: { stiffness: 140, damping: 16, mass: 1 },
        snappy: { stiffness: 300, damping: 22, mass: 1 },
        bouncy: { stiffness: 200, damping: 10, mass: 1 },
      },
      duration: { fast: 0.25, base: 0.55, slow: 1.1 },
      stagger: 0.11,
      overshoot: 'subtle',
      camera: 'locked',
    },
    sound: {
      gain: -2,
      sounds: {
        appear: { preset: 'tick', pitch: -5 },
        click: { preset: 'click', pitch: -6, gain: -3 },
        typing: { preset: 'typing', pitch: -3 },
        transition: { preset: 'swoosh', gain: -4 },
        swipe: { preset: 'swoosh', pitch: -3, gain: -3 },
        highlight: { preset: 'chime', pitch: 3 },
        success: { preset: 'success' },
        hit: { preset: 'click', pitch: -9 },
      },
    },
    caption: {
      mode: 'highlight',
      family: 'body',
      size: 64,
      weight: 600,
      color: 'ink',
      highlight: 'accent',
      background: 'none',
      backgroundOpacity: 0,
      padding: [24, 10],
      radius: 0,
      outline: 5,
    },
  },
  { aa: true },
);
