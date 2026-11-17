import { defineTheme } from '../define.ts';

/** A notebook page: serif ink on warm off-white, blue-black ink with a red pen, ruled lines, paper fibre, slow deliberate motion. */
export const paper = defineTheme(
  {
    id: 'paper',
    name: 'Paper',
    description:
      'A notebook page: Source Serif 4 in blue-black ink on warm off-white, a red-pen accent, typewriter labels, faint ruled lines, paper texture and slow, deliberate easing.',
    mode: 'light',
    colors: {
      bg: { oklch: [0.955, 0.022, 92] },
      surface: { oklch: [0.92, 0.026, 90] },
      ink: { oklch: [0.25, 0.04, 262] },
      muted: { oklch: [0.47, 0.04, 262] },
      accent: { oklch: [0.45, 0.15, 262] },
      accent2: { oklch: [0.52, 0.19, 28] },
      positive: { oklch: [0.46, 0.1, 150] },
      caution: { oklch: [0.52, 0.11, 72] },
      negative: { oklch: [0.5, 0.19, 28] },
      grid: { oklch: [0.84, 0.04, 235] },
    },
    type: {
      families: { display: 'Source Serif 4', body: 'Source Serif 4', mono: 'JetBrains Mono', math: 'STIX Two Math' },
      labelFamily: 'mono',
      scale: { display: 104, headline: 66, title: 46, body: 36, caption: 26, label: 20, code: 26 },
      weights: { display: 700, headline: 650, title: 600, body: 400, strong: 600 },
      tracking: { display: -0.01, headline: -0.005, title: 0, body: 0, label: 0.05 },
      lineHeight: { display: 1.05, body: 1.5 },
      quote: { family: 'display', italic: true },
    },
    shape: {
      radius: { sm: 2, md: 6, lg: 12 },
      stroke: { thin: 1.5, regular: 2.5, bold: 4 },
      corner: 'round',
      dash: [],
    },
    texture: { grain: 0.1, paper: 0.6 },
    motion: {
      easing: { enter: 'quad-out', exit: 'quad-in', move: 'ease-in-out', emphasis: 'sine-in-out' },
      spring: {
        gentle: { stiffness: 80, damping: 18, mass: 1 },
        snappy: { stiffness: 200, damping: 26, mass: 1 },
        bouncy: { stiffness: 150, damping: 15, mass: 1 },
      },
      duration: { fast: 0.35, base: 0.8, slow: 1.6 },
      stagger: 0.14,
      overshoot: 'none',
      camera: 'drift',
    },
    sound: {
      gain: -4,
      sounds: {
        appear: { preset: 'tick', pitch: -3 },
        typing: { preset: 'typing' },
        click: { preset: 'click', pitch: -2, gain: -2 },
        transition: { preset: 'swoosh', gain: -4 },
        swipe: { preset: 'swoosh', pitch: -2, gain: -2 },
        highlight: { preset: 'chime', pitch: -5, gain: -5 },
        success: { preset: 'chime', pitch: -2, gain: -4 },
      },
    },
    caption: {
      mode: 'highlight',
      family: 'display',
      size: 48,
      weight: 500,
      color: 'ink',
      highlight: 'accent2',
      background: 'surface',
      backgroundOpacity: 0.92,
      padding: [28, 14],
      radius: 4,
      outline: 0,
    },
  },
  { aa: true },
);
