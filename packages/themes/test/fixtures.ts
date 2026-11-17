import type { ThemeInput } from '../src/types.ts';

/** A small valid theme for tests: a dark slate look with a cyan accent. */
export function sampleInput(): ThemeInput {
  return {
    id: 'sample',
    name: 'Sample',
    description: 'A test theme.',
    mode: 'dark',
    colors: {
      bg: '#10141c',
      surface: '#19202b',
      ink: '#f1f5f9',
      muted: '#a8b3c4',
      accent: { oklch: [0.8, 0.13, 210] },
      accent2: 'oklch(0.82 0.15 85)',
      positive: '#4ade80',
      caution: '#fbbf24',
      negative: '#f87171',
      grid: '#2a3342',
    },
    type: {
      families: { display: 'Inter', body: 'Inter', mono: 'JetBrains Mono', math: 'STIX Two Math' },
      labelFamily: 'body',
      scale: { display: 96, headline: 64, title: 44, body: 32, caption: 24, label: 20, code: 28 },
      weights: { display: 800, headline: 700, title: 650, body: 400, strong: 600 },
      tracking: { display: -0.02, headline: -0.01, title: 0, body: 0, label: 0.04 },
      lineHeight: { display: 1.05, body: 1.4 },
      quote: { family: 'body', italic: true },
    },
    shape: {
      radius: { sm: 4, md: 8, lg: 16 },
      stroke: { thin: 1, regular: 2, bold: 4 },
      corner: 'round',
      dash: [],
    },
    motion: {
      easing: { enter: 'cubic-out', exit: 'cubic-in', move: 'cubic-in-out', emphasis: 'back-out' },
      spring: {
        gentle: { stiffness: 120, damping: 20, mass: 1 },
        snappy: { stiffness: 300, damping: 28, mass: 1 },
        bouncy: { stiffness: 220, damping: 12, mass: 1 },
      },
      duration: { fast: 0.2, base: 0.45, slow: 0.9 },
      stagger: 0.08,
      overshoot: 'subtle',
      camera: 'drift',
    },
  };
}
