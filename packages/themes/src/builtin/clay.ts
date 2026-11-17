import { defineTheme } from '../define.ts';

/** Warm editorial: a serif display on cream, a terracotta accent, soft corners and calm, unhurried motion. */
export const clay = defineTheme(
  {
    id: 'clay',
    name: 'Clay',
    description:
      'A warm editorial look: Source Serif 4 headlines over Inter text, cream paper, a terracotta accent, soft corners and gentle easing.',
    mode: 'light',
    colors: {
      bg: { oklch: [0.965, 0.014, 85] },
      surface: { oklch: [0.935, 0.02, 80] },
      ink: { oklch: [0.27, 0.025, 55] },
      muted: { oklch: [0.46, 0.03, 60] },
      accent: { oklch: [0.58, 0.14, 40] },
      accent2: { oklch: [0.5, 0.07, 165] },
      positive: { oklch: [0.48, 0.12, 150] },
      caution: { oklch: [0.55, 0.12, 70] },
      negative: { oklch: [0.5, 0.17, 27] },
      grid: { oklch: [0.88, 0.018, 80] },
    },
    type: {
      families: { display: 'Source Serif 4', body: 'Inter', mono: 'JetBrains Mono', math: 'STIX Two Math' },
      labelFamily: 'body',
      scale: { display: 112, headline: 68, title: 46, body: 34, caption: 26, label: 20, code: 28 },
      weights: { display: 480, headline: 500, title: 560, body: 400, strong: 560 },
      tracking: { display: -0.02, headline: -0.015, title: -0.005, body: 0, label: 0.02 },
      lineHeight: { display: 1.05, body: 1.5 },
      quote: { family: 'display', italic: true },
    },
    shape: {
      radius: { sm: 8, md: 16, lg: 28 },
      stroke: { thin: 1.5, regular: 2.5, bold: 4 },
      corner: 'round',
      dash: [],
    },
    texture: { grain: 0.05, paper: 0.25 },
    motion: {
      easing: {
        enter: { name: 'cubic-bezier', points: [0.2, 0.8, 0.2, 1] },
        exit: 'cubic-in',
        move: 'cubic-in-out',
        emphasis: 'sine-in-out',
      },
      spring: {
        gentle: { stiffness: 110, damping: 22, mass: 1 },
        snappy: { stiffness: 260, damping: 30, mass: 1 },
        bouncy: { stiffness: 200, damping: 16, mass: 1 },
      },
      duration: { fast: 0.25, base: 0.6, slow: 1.2 },
      stagger: 0.09,
      overshoot: 'none',
      camera: 'drift',
    },
    sound: {
      gain: -3,
      sounds: {
        appear: { preset: 'pop', gain: -4, pitch: -2 },
        click: { preset: 'click', gain: -3 },
        transition: { preset: 'whoosh', gain: -6 },
        swipe: { preset: 'swoosh', gain: -3 },
        highlight: { preset: 'chime' },
        success: { preset: 'chime', pitch: 4 },
        notify: { preset: 'notification', gain: -3 },
      },
    },
    caption: {
      mode: 'highlight',
      family: 'display',
      size: 50,
      weight: 500,
      color: 'ink',
      highlight: 'accent',
      background: 'surface',
      backgroundOpacity: 0.92,
      padding: [30, 16],
      radius: 14,
      outline: 0,
    },
  },
  { aa: true },
);
