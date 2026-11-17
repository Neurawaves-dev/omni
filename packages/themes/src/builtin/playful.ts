import { defineTheme } from '../define.ts';

/** Bright and bouncy: black-weight Inter on butter yellow, pink and violet, pill shapes, thick strokes and a visible bounce. */
export const playful = defineTheme(
  {
    id: 'playful',
    name: 'Playful',
    description:
      'A friendly, energetic look: very heavy Inter on butter yellow, hot pink and violet, pill shapes, thick strokes, springs that overshoot and elastic emphasis.',
    mode: 'light',
    colors: {
      bg: { oklch: [0.975, 0.035, 95] },
      surface: { oklch: [0.995, 0.008, 95] },
      ink: { oklch: [0.27, 0.11, 290] },
      muted: { oklch: [0.46, 0.09, 290] },
      accent: { oklch: [0.6, 0.24, 358] },
      accent2: { oklch: [0.52, 0.22, 285] },
      positive: { oklch: [0.55, 0.17, 155] },
      caution: { oklch: [0.62, 0.17, 52] },
      negative: { oklch: [0.56, 0.23, 25] },
      grid: { oklch: [0.91, 0.05, 95] },
    },
    type: {
      families: { display: 'Inter', body: 'Inter', mono: 'JetBrains Mono', math: 'STIX Two Math' },
      labelFamily: 'display',
      scale: { display: 120, headline: 76, title: 52, body: 36, caption: 28, label: 22, code: 28 },
      weights: { display: 900, headline: 850, title: 800, body: 500, strong: 800 },
      tracking: { display: -0.035, headline: -0.025, title: -0.015, body: 0, label: 0.03 },
      lineHeight: { display: 1, body: 1.45 },
      quote: { family: 'body', italic: true },
    },
    shape: {
      radius: { sm: 20, md: 36, lg: 64 },
      stroke: { thin: 4, regular: 7, bold: 12 },
      corner: 'pill',
      dash: [],
    },
    motion: {
      easing: {
        enter: { name: 'back-out', overshoot: 2.2 },
        exit: { name: 'back-in', overshoot: 1.5 },
        move: 'quint-in-out',
        emphasis: { name: 'elastic-out', amplitude: 1, period: 0.4 },
      },
      spring: {
        gentle: { stiffness: 150, damping: 14, mass: 1 },
        snappy: { stiffness: 350, damping: 20, mass: 1 },
        bouncy: { stiffness: 260, damping: 8, mass: 1 },
      },
      duration: { fast: 0.3, base: 0.6, slow: 1.1 },
      stagger: 0.07,
      overshoot: 'playful',
      camera: 'drift',
    },
    sound: {
      gain: -1,
      sounds: {
        appear: { preset: 'pop', gain: 2 },
        click: { preset: 'pop', pitch: 5 },
        tick: { preset: 'pop', pitch: 9, gain: -4 },
        transition: { preset: 'swoosh' },
        swipe: { preset: 'swoosh', pitch: 4 },
        highlight: { preset: 'chime', pitch: 5 },
        hit: { preset: 'pop', pitch: -7 },
        success: { preset: 'success', gain: 2 },
        notify: { preset: 'notification', pitch: 3 },
      },
    },
    caption: {
      mode: 'karaoke',
      family: 'display',
      size: 62,
      weight: 900,
      color: 'ink',
      highlight: 'accent',
      background: 'surface',
      backgroundOpacity: 1,
      padding: [34, 18],
      radius: 40,
      outline: 0,
    },
  },
  { aa: true },
);
