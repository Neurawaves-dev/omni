import { defineTheme } from '../define.ts';

/** Film noir: thin serif display, near-black ground, heavy grain, crimson and gold, slow cinematic motion with a push-in. */
export const noir = defineTheme(
  {
    id: 'noir',
    name: 'Noir',
    description:
      'A cinematic look: thin Source Serif 4 on near-black, heavy film grain, a crimson accent with gold highlights, long eases and a slow push-in.',
    mode: 'dark',
    colors: {
      bg: { oklch: [0.135, 0.004, 270] },
      surface: { oklch: [0.18, 0.006, 270] },
      ink: { oklch: [0.94, 0.003, 90] },
      muted: { oklch: [0.7, 0.01, 90] },
      accent: { oklch: [0.62, 0.22, 22] },
      accent2: { oklch: [0.82, 0.12, 85] },
      positive: { oklch: [0.74, 0.14, 150] },
      caution: { oklch: [0.78, 0.14, 65] },
      negative: { oklch: [0.68, 0.2, 25] },
      grid: { oklch: [0.27, 0.005, 270] },
    },
    type: {
      families: { display: 'Source Serif 4', body: 'Inter', mono: 'JetBrains Mono', math: 'STIX Two Math' },
      labelFamily: 'body',
      scale: { display: 120, headline: 72, title: 48, body: 30, caption: 24, label: 18, code: 26 },
      weights: { display: 300, headline: 300, title: 400, body: 350, strong: 500 },
      tracking: { display: 0.02, headline: 0.015, title: 0.01, body: 0.01, label: 0.2 },
      lineHeight: { display: 1, body: 1.5 },
      quote: { family: 'display', italic: true },
    },
    shape: {
      radius: { sm: 0, md: 2, lg: 4 },
      stroke: { thin: 1, regular: 1.5, bold: 3 },
      corner: 'sharp',
      dash: [],
    },
    texture: { grain: 0.4 },
    motion: {
      easing: {
        enter: 'quart-out',
        exit: 'quart-in',
        move: { name: 'cubic-bezier', points: [0.65, 0, 0.35, 1] },
        emphasis: 'sine-out',
      },
      spring: {
        gentle: { stiffness: 70, damping: 18, mass: 1 },
        snappy: { stiffness: 160, damping: 24, mass: 1 },
        bouncy: { stiffness: 120, damping: 14, mass: 1 },
      },
      duration: { fast: 0.4, base: 0.9, slow: 1.8 },
      stagger: 0.15,
      overshoot: 'none',
      camera: 'push',
    },
    sound: {
      gain: -3,
      sounds: {
        appear: { preset: 'swoosh', gain: -10, pitch: -7 },
        click: { preset: 'click', pitch: -5 },
        transition: { preset: 'whoosh' },
        build: { preset: 'riser' },
        hit: { preset: 'impact' },
        highlight: { preset: 'chime', pitch: -7, gain: -4 },
        success: { preset: 'chime', pitch: -5, gain: -4 },
        error: { preset: 'error', gain: -3 },
      },
    },
    caption: {
      mode: 'highlight',
      family: 'display',
      size: 52,
      weight: 400,
      color: 'ink',
      highlight: 'accent2',
      background: 'none',
      backgroundOpacity: 0,
      padding: [24, 10],
      radius: 0,
      outline: 3,
    },
  },
  { aa: true },
);
