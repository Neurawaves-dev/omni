import { defineTheme } from '../define.ts';

/** International style: heavy tight Inter on white, one red accent, square corners, fast exponential motion. */
export const swiss = defineTheme(
  {
    id: 'swiss',
    name: 'Swiss',
    description:
      'The International style: very large, tight, heavy Inter on white, a single red accent, no rounding, thick rules and fast exponential motion.',
    mode: 'light',
    colors: {
      bg: { oklch: [0.985, 0, 0] },
      surface: { oklch: [0.955, 0, 0] },
      ink: { oklch: [0.16, 0, 0] },
      muted: { oklch: [0.46, 0, 0] },
      accent: { oklch: [0.58, 0.235, 28] },
      accent2: { oklch: [0.5, 0.2, 262] },
      positive: { oklch: [0.5, 0.15, 150] },
      caution: { oklch: [0.6, 0.15, 70] },
      negative: { oklch: [0.52, 0.22, 27] },
      grid: { oklch: [0.86, 0, 0] },
    },
    type: {
      families: { display: 'Inter', body: 'Inter', mono: 'JetBrains Mono', math: 'STIX Two Math' },
      labelFamily: 'body',
      scale: { display: 128, headline: 72, title: 48, body: 32, caption: 24, label: 20, code: 26 },
      weights: { display: 800, headline: 760, title: 700, body: 400, strong: 700 },
      tracking: { display: -0.04, headline: -0.03, title: -0.02, body: 0, label: 0.08 },
      lineHeight: { display: 0.98, body: 1.4 },
      quote: { family: 'body', italic: false },
    },
    shape: {
      radius: { sm: 0, md: 0, lg: 0 },
      stroke: { thin: 2, regular: 4, bold: 10 },
      corner: 'sharp',
      dash: [],
    },
    motion: {
      easing: { enter: 'expo-out', exit: 'expo-in', move: 'quart-in-out', emphasis: 'expo-out' },
      spring: {
        gentle: { stiffness: 180, damping: 26, mass: 1 },
        snappy: { stiffness: 420, damping: 40, mass: 1 },
        bouncy: { stiffness: 300, damping: 22, mass: 1 },
      },
      duration: { fast: 0.18, base: 0.4, slow: 0.8 },
      stagger: 0.05,
      overshoot: 'none',
      camera: 'locked',
    },
    sound: {
      gain: -3,
      sounds: {
        appear: { preset: 'click' },
        transition: { preset: 'swoosh' },
        swipe: { preset: 'swoosh', pitch: 3 },
        tick: { preset: 'tick' },
        hit: { preset: 'impact', gain: -8 },
        highlight: { preset: 'tick', pitch: 5 },
        success: { preset: 'success', gain: -4 },
      },
    },
    caption: {
      mode: 'highlight',
      family: 'body',
      size: 52,
      weight: 700,
      color: 'ink',
      highlight: 'accent',
      background: 'surface',
      backgroundOpacity: 1,
      padding: [28, 12],
      radius: 0,
      outline: 0,
    },
  },
  { aa: true },
);
