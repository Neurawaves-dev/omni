/**
 * The mapping from what a vision model sees in a reference image (a palette, a
 * type mood, a motion feel) to theme tokens. It is plain deterministic code:
 * the same description always gives the same theme. Fonts come only from the
 * families @omni/text bundles, matched by category (the nearest bundled
 * family) unless the model already named one of them. Contrast is left to
 * `repairContrast`.
 */
import { hexToOklch, type Oklch } from '../oklch.ts';
import type { ThemeColorInput, ThemeInput, ThemeMotion } from '../types.ts';
import { themeFontFamilies } from '../validate.ts';

export const FONT_CATEGORIES = ['serif', 'sans', 'mono', 'handwriting'] as const;
export const WEIGHTS = ['light', 'regular', 'bold', 'black'] as const;
export const TRACKINGS = ['tight', 'normal', 'wide'] as const;
export const FEELS = ['calm', 'brisk', 'bouncy', 'stepped', 'cinematic', 'precise'] as const;

export type FontLook = {
  category: (typeof FONT_CATEGORIES)[number];
  /** The family the model recognised, if any; used when it is one of the bundled families. */
  name?: string;
  weight: (typeof WEIGHTS)[number];
  tracking: (typeof TRACKINGS)[number];
};

/** What the model reports about a reference image. */
export type ReferenceLook = {
  name: string;
  summary: string;
  palette: {
    bg: string;
    ink: string;
    accent: string;
    surface?: string;
    muted?: string;
    accent2?: string;
    positive?: string;
    caution?: string;
    negative?: string;
    grid?: string;
  };
  type: { display: FontLook; body: FontLook; size: 'compact' | 'balanced' | 'large' };
  shape: { corner: 'sharp' | 'round' | 'pill'; stroke: 'thin' | 'regular' | 'bold'; dashed: boolean };
  texture: { grain: number; paper: number; scanlines: number };
  motion: { feel: (typeof FEELS)[number]; camera: 'locked' | 'drift' | 'push' };
};

/** The bundled family for each category. */
const BY_CATEGORY: Record<FontLook['category'], string> = {
  serif: 'Source Serif 4',
  sans: 'Inter',
  mono: 'JetBrains Mono',
  handwriting: 'Caveat',
};

/** The bundled family nearest to a described font: its own name if bundled, else the category's. */
export function nearestFont(look: FontLook): string {
  const bundled = themeFontFamilies();
  const named = bundled.find((f) => f.toLowerCase() === (look.name ?? '').trim().toLowerCase());
  return named ?? BY_CATEGORY[look.category];
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const round = (value: number, digits = 3): number => Number(value.toFixed(digits));
const WEIGHT_VALUE = { light: 300, regular: 400, bold: 700, black: 900 } as const;
const TRACKING_VALUE = { tight: -0.03, normal: -0.01, wide: 0.03 } as const;
const SIZE_FACTOR = { compact: 0.88, balanced: 1, large: 1.14 } as const;

function mapColors(p: ReferenceLook['palette']): { colors: Record<string, ThemeColorInput>; mode: 'light' | 'dark' } {
  const bg = hexToOklch(p.bg);
  const ink = hexToOklch(p.ink);
  const accent = hexToOklch(p.accent);
  const dark = bg[0] < 0.55;
  const toward = (from: Oklch, to: Oklch, amount: number): Oklch => [
    clamp(from[0] + (to[0] - from[0]) * amount, 0, 1),
    from[1],
    from[2],
  ];
  const given = (hex: string | undefined, fallback: Oklch): ThemeColorInput =>
    hex === undefined ? { oklch: roundedOklch(fallback) } : hex;
  const status = (hue: number): Oklch => [dark ? 0.76 : 0.5, 0.14, hue];
  const colors: Record<string, ThemeColorInput> = {
    bg: p.bg,
    surface: given(p.surface, [clamp(bg[0] + (dark ? 0.05 : -0.035), 0, 1), bg[1], bg[2]]),
    ink: p.ink,
    muted: given(p.muted, toward(ink, bg, 0.3)),
    accent: p.accent,
    accent2: given(p.accent2, [accent[0], accent[1], (accent[2] + 140) % 360]),
    positive: given(p.positive, status(150)),
    caution: given(p.caution, status(80)),
    negative: given(p.negative, status(27)),
    grid: given(p.grid, toward(bg, ink, 0.12)),
  };
  return { colors, mode: dark ? 'dark' : 'light' };
}

function roundedOklch(value: Oklch): [number, number, number] {
  return [round(value[0]), round(value[1]), round(((value[2] % 360) + 360) % 360, 1)];
}

const SPRINGS = {
  calm: {
    gentle: { stiffness: 110, damping: 22, mass: 1 },
    snappy: { stiffness: 260, damping: 30, mass: 1 },
    bouncy: { stiffness: 200, damping: 16, mass: 1 },
  },
  brisk: {
    gentle: { stiffness: 180, damping: 24, mass: 1 },
    snappy: { stiffness: 380, damping: 34, mass: 1 },
    bouncy: { stiffness: 300, damping: 18, mass: 1 },
  },
  bouncy: {
    gentle: { stiffness: 150, damping: 14, mass: 1 },
    snappy: { stiffness: 320, damping: 20, mass: 1 },
    bouncy: { stiffness: 240, damping: 9, mass: 1 },
  },
  slow: {
    gentle: { stiffness: 70, damping: 20, mass: 1.2 },
    snappy: { stiffness: 160, damping: 28, mass: 1.1 },
    bouncy: { stiffness: 120, damping: 15, mass: 1.1 },
  },
} as const;

type Feel = Omit<ThemeMotion, 'camera'>;

const FEEL: Record<ReferenceLook['motion']['feel'], Feel> = {
  calm: {
    easing: {
      enter: { name: 'cubic-bezier', points: [0.2, 0.8, 0.2, 1] },
      exit: 'cubic-in',
      move: 'cubic-in-out',
      emphasis: 'sine-in-out',
    },
    spring: SPRINGS.calm,
    duration: { fast: 0.25, base: 0.6, slow: 1.2 },
    stagger: 0.09,
    overshoot: 'none',
  },
  brisk: {
    easing: { enter: 'expo-out', exit: 'expo-in', move: 'quart-in-out', emphasis: 'cubic-out' },
    spring: SPRINGS.brisk,
    duration: { fast: 0.15, base: 0.4, slow: 0.8 },
    stagger: 0.05,
    overshoot: 'subtle',
  },
  bouncy: {
    easing: { enter: 'back-out', exit: 'back-in', move: 'cubic-in-out', emphasis: 'elastic-out' },
    spring: SPRINGS.bouncy,
    duration: { fast: 0.3, base: 0.55, slow: 1 },
    stagger: 0.07,
    overshoot: 'playful',
  },
  stepped: {
    easing: { enter: 'quart-out', exit: 'quart-in', move: 'quart-in-out', emphasis: { name: 'steps', count: 4 } },
    spring: SPRINGS.brisk,
    duration: { fast: 0.12, base: 0.25, slow: 0.5 },
    stagger: 0.03,
    overshoot: 'none',
  },
  cinematic: {
    easing: { enter: 'quart-out', exit: 'quart-in', move: 'quart-in-out', emphasis: 'sine-in-out' },
    spring: SPRINGS.slow,
    duration: { fast: 0.5, base: 1.1, slow: 2.2 },
    stagger: 0.15,
    overshoot: 'none',
  },
  precise: {
    easing: { enter: 'quint-out', exit: 'quint-in', move: 'quint-in-out', emphasis: 'sine-in-out' },
    spring: SPRINGS.brisk,
    duration: { fast: 0.18, base: 0.45, slow: 0.9 },
    stagger: 0.04,
    overshoot: 'none',
  },
};

const STROKE = {
  thin: { thin: 1, regular: 1.5, bold: 2.5 },
  regular: { thin: 1.5, regular: 2.5, bold: 4 },
  bold: { thin: 3, regular: 6, bold: 10 },
} as const;
const RADIUS = {
  sharp: { sm: 0, md: 0, lg: 0 },
  round: { sm: 8, md: 16, lg: 28 },
  pill: { sm: 16, md: 32, lg: 64 },
} as const;

/** Map a described look to a theme input. It does not check contrast. */
export function mapLook(look: ReferenceLook, id: string, name: string): ThemeInput {
  const { colors, mode } = mapColors(look.palette);
  const display = look.type.display;
  const body = look.type.body;
  const size = SIZE_FACTOR[look.type.size];
  const px = (value: number): number => Math.round(value * size);
  const displayWeight = WEIGHT_VALUE[display.weight];
  const bodyWeight = clamp(WEIGHT_VALUE[body.weight], 300, 500);
  const displayTracking = TRACKING_VALUE[display.tracking];
  return {
    id,
    name,
    description: look.summary,
    mode,
    colors: colors as ThemeInput['colors'],
    type: {
      families: {
        display: nearestFont(display),
        body: nearestFont(body),
        mono: 'JetBrains Mono',
        math: 'STIX Two Math',
      },
      labelFamily: body.category === 'mono' ? 'mono' : 'body',
      scale: {
        display: px(104),
        headline: px(66),
        title: px(45),
        body: px(33),
        caption: px(25),
        label: px(20),
        code: px(28),
      },
      weights: {
        display: displayWeight,
        headline: clamp(displayWeight - 100, 300, 900),
        title: clamp(displayWeight - 200, 300, 900),
        body: bodyWeight,
        strong: Math.min(900, bodyWeight + 200),
      },
      tracking: {
        display: displayTracking,
        headline: round(displayTracking * 0.75),
        title: round(displayTracking * 0.3),
        body: 0,
        label: 0.04,
      },
      lineHeight: { display: 1.05, body: 1.5 },
      quote: {
        family: display.category === 'sans' || display.category === 'mono' ? 'body' : 'display',
        italic: body.category === 'serif' || display.category === 'serif',
      },
    },
    shape: {
      radius: { ...RADIUS[look.shape.corner] },
      stroke: { ...STROKE[look.shape.stroke] },
      corner: look.shape.corner,
      dash: look.shape.dashed ? [10, 6] : [],
    },
    texture: {
      grain: round(clamp(look.texture.grain, 0, 1), 2),
      paper: round(clamp(look.texture.paper, 0, 1), 2),
      scanlines: round(clamp(look.texture.scanlines, 0, 1), 2),
    },
    motion: { ...FEEL[look.motion.feel], camera: look.motion.camera },
  };
}

/** A theme id from a name: lower case, letters and digits, single hyphens, starting with a letter. */
export function slugify(text: string, fallback = 'reference'): string {
  const slug = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^[0-9-]+/, '');
  return slug === '' ? fallback : slug.slice(0, 40).replace(/-+$/, '');
}
