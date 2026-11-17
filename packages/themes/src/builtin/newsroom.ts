import { defineTheme } from '../define.ts';

/** Broadcast news: heavy Inter headlines and serif body on navy, a red bar and gold highlight, quick confident motion. */
export const newsroom = defineTheme(
  {
    id: 'newsroom',
    name: 'Newsroom',
    description:
      'A broadcast look: heavy Inter headlines, serif body text, deep navy with a red accent and gold highlights, thick rules, scanlines and brisk, confident motion.',
    mode: 'dark',
    colors: {
      bg: { oklch: [0.25, 0.065, 258] },
      surface: { oklch: [0.31, 0.075, 258] },
      ink: { oklch: [0.985, 0.004, 250] },
      muted: { oklch: [0.82, 0.04, 252] },
      accent: { oklch: [0.66, 0.23, 27] },
      accent2: { oklch: [0.85, 0.15, 88] },
      positive: { oklch: [0.8, 0.15, 150] },
      caution: { oklch: [0.8, 0.15, 60] },
      negative: { oklch: [0.72, 0.21, 25] },
      grid: { oklch: [0.4, 0.07, 258] },
    },
    type: {
      families: { display: 'Inter', body: 'Source Serif 4', mono: 'JetBrains Mono', math: 'STIX Two Math' },
      labelFamily: 'display',
      scale: { display: 104, headline: 68, title: 48, body: 34, caption: 26, label: 20, code: 26 },
      weights: { display: 820, headline: 800, title: 700, body: 400, strong: 800 },
      tracking: { display: -0.025, headline: -0.02, title: -0.01, body: 0, label: 0.12 },
      lineHeight: { display: 1.02, body: 1.4 },
      quote: { family: 'body', italic: true },
    },
    shape: {
      radius: { sm: 2, md: 4, lg: 8 },
      stroke: { thin: 2, regular: 4, bold: 8 },
      corner: 'sharp',
      dash: [],
    },
    texture: { scanlines: 0.08 },
    motion: {
      easing: {
        enter: 'cubic-out',
        exit: 'cubic-in',
        move: 'cubic-in-out',
        emphasis: { name: 'back-out', overshoot: 1.1 },
      },
      spring: {
        gentle: { stiffness: 200, damping: 26, mass: 1 },
        snappy: { stiffness: 380, damping: 34, mass: 1 },
        bouncy: { stiffness: 260, damping: 16, mass: 1 },
      },
      duration: { fast: 0.22, base: 0.5, slow: 1 },
      stagger: 0.07,
      overshoot: 'subtle',
      camera: 'push',
    },
    sound: {
      gain: -2,
      sounds: {
        appear: { preset: 'swoosh', pitch: 2 },
        transition: { preset: 'whoosh' },
        hit: { preset: 'impact', gain: -3 },
        highlight: { preset: 'notification', gain: -4 },
        notify: { preset: 'notification' },
        click: { preset: 'click' },
        build: { preset: 'riser', gain: -3 },
      },
    },
    caption: {
      mode: 'highlight',
      family: 'display',
      size: 50,
      weight: 700,
      color: 'ink',
      highlight: 'accent2',
      background: 'surface',
      backgroundOpacity: 0.95,
      padding: [30, 14],
      radius: 2,
      outline: 0,
    },
  },
  { aa: true },
);
