import { defineTheme } from '../define.ts';

/** A journal figure: Inter headings over serif body text on white, a colorblind-safe palette, thin precise strokes, even motion. */
export const scientific = defineTheme(
  {
    id: 'scientific',
    name: 'Scientific',
    description:
      'A lecture or paper figure: Inter headings, Source Serif 4 body text and STIX math on white, a palette that stays readable for color-blind viewers, thin strokes and even sine easing.',
    mode: 'light',
    colors: {
      bg: { oklch: [0.995, 0, 0] },
      surface: { oklch: [0.965, 0.004, 250] },
      ink: { oklch: [0.23, 0.012, 255] },
      muted: { oklch: [0.46, 0.02, 255] },
      accent: { oklch: [0.5, 0.13, 245] },
      accent2: { oklch: [0.55, 0.16, 48] },
      positive: { oklch: [0.5, 0.12, 168] },
      caution: { oklch: [0.56, 0.12, 82] },
      negative: { oklch: [0.52, 0.19, 28] },
      grid: { oklch: [0.91, 0.004, 250] },
    },
    type: {
      families: { display: 'Inter', body: 'Source Serif 4', mono: 'JetBrains Mono', math: 'STIX Two Math' },
      labelFamily: 'display',
      scale: { display: 84, headline: 58, title: 42, body: 34, caption: 26, label: 20, code: 26 },
      weights: { display: 650, headline: 650, title: 600, body: 400, strong: 600 },
      tracking: { display: -0.015, headline: -0.01, title: 0, body: 0, label: 0.03 },
      lineHeight: { display: 1.1, body: 1.5 },
      quote: { family: 'body', italic: true },
    },
    shape: {
      radius: { sm: 2, md: 4, lg: 8 },
      stroke: { thin: 1.5, regular: 2, bold: 3.5 },
      corner: 'round',
      dash: [],
    },
    motion: {
      easing: { enter: 'sine-out', exit: 'sine-in', move: 'sine-in-out', emphasis: 'quad-out' },
      spring: {
        gentle: { stiffness: 100, damping: 20, mass: 1 },
        snappy: { stiffness: 220, damping: 28, mass: 1 },
        bouncy: { stiffness: 160, damping: 14, mass: 1 },
      },
      duration: { fast: 0.3, base: 0.6, slow: 1.2 },
      stagger: 0.1,
      overshoot: 'none',
      camera: 'locked',
    },
    sound: {
      gain: -4,
      sounds: {
        appear: { preset: 'tick' },
        click: { preset: 'click' },
        transition: { preset: 'swoosh', gain: -5 },
        highlight: { preset: 'chime', pitch: 2, gain: -6 },
        success: { preset: 'success', gain: -6 },
        error: { preset: 'error', gain: -4 },
      },
    },
    caption: {
      mode: 'highlight',
      family: 'display',
      size: 48,
      weight: 500,
      color: 'ink',
      highlight: 'accent',
      background: 'surface',
      backgroundOpacity: 0.9,
      padding: [26, 12],
      radius: 4,
      outline: 0,
    },
  },
  { aa: true },
);
