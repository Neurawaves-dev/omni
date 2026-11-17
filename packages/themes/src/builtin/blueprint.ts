import { defineTheme } from '../define.ts';

/** Engineering drawing: white and cyan hairlines on blue, light mono lettering, dashed construction strokes. */
export const blueprint = defineTheme(
  {
    id: 'blueprint',
    name: 'Blueprint',
    description:
      'White hairlines on drafting blue: light JetBrains Mono lettering, dashed strokes, square corners and a slow push-in that draws things on.',
    mode: 'dark',
    colors: {
      bg: { oklch: [0.4, 0.13, 258] },
      surface: { oklch: [0.45, 0.13, 258] },
      ink: { oklch: [0.99, 0.01, 250] },
      muted: { oklch: [0.9, 0.05, 250] },
      accent: { oklch: [0.9, 0.12, 205] },
      accent2: { oklch: [0.93, 0.14, 98] },
      positive: { oklch: [0.88, 0.16, 150] },
      caution: { oklch: [0.88, 0.14, 60] },
      negative: { oklch: [0.86, 0.13, 20] },
      grid: { oklch: [0.55, 0.1, 255] },
    },
    type: {
      families: { display: 'JetBrains Mono', body: 'Inter', mono: 'JetBrains Mono', math: 'STIX Two Math' },
      labelFamily: 'mono',
      scale: { display: 88, headline: 58, title: 42, body: 32, caption: 24, label: 20, code: 26 },
      weights: { display: 300, headline: 300, title: 400, body: 400, strong: 600 },
      tracking: { display: 0, headline: 0, title: 0.01, body: 0.01, label: 0.1 },
      lineHeight: { display: 1.15, body: 1.45 },
      quote: { family: 'body', italic: false },
    },
    shape: {
      radius: { sm: 0, md: 0, lg: 0 },
      stroke: { thin: 1, regular: 1.5, bold: 3 },
      corner: 'sharp',
      dash: [10, 6],
    },
    texture: { grain: 0.04 },
    motion: {
      easing: { enter: 'quad-out', exit: 'quad-in', move: 'sine-in-out', emphasis: 'quad-out' },
      spring: {
        gentle: { stiffness: 100, damping: 20, mass: 1 },
        snappy: { stiffness: 240, damping: 30, mass: 1 },
        bouncy: { stiffness: 180, damping: 18, mass: 1 },
      },
      duration: { fast: 0.3, base: 0.7, slow: 1.4 },
      stagger: 0.12,
      overshoot: 'none',
      camera: 'push',
    },
    sound: {
      gain: -3,
      sounds: {
        appear: { preset: 'tick', pitch: -2 },
        click: { preset: 'click', pitch: -2 },
        typing: { preset: 'typing', gain: -2 },
        transition: { preset: 'whoosh', gain: -8 },
        swipe: { preset: 'swoosh', gain: -4 },
        build: { preset: 'riser', gain: -4 },
        highlight: { preset: 'chime', pitch: 2, gain: -4 },
        success: { preset: 'success', gain: -3 },
      },
    },
    caption: {
      mode: 'highlight',
      family: 'mono',
      size: 42,
      weight: 400,
      color: 'ink',
      highlight: 'accent2',
      background: 'surface',
      backgroundOpacity: 0.9,
      padding: [24, 12],
      radius: 0,
      outline: 0,
    },
  },
  { aa: true },
);
