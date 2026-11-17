/**
 * The theme token schema (design section 18). `Theme` is the checked form
 * every consumer reads; `ThemeInput` is what authors and models write, with
 * the optional parts left out and colors as hex or OKLCH. The JSON Schema in
 * `schema/theme.schema.json` is generated from `ThemeInput`.
 */

import type { PresetName, SoundRole } from '@omni/audio';
import type { Easing } from '@omni/core';

/** The ten color roles. */
export const COLOR_ROLES = [
  'bg',
  'surface',
  'ink',
  'muted',
  'accent',
  'accent2',
  'positive',
  'caution',
  'negative',
  'grid',
] as const;
export type ColorRole = (typeof COLOR_ROLES)[number];

/** Roles that may carry text: they are checked for contrast against the grounds (bg, surface). */
export const TEXT_ROLES = ['ink', 'muted', 'accent', 'accent2', 'positive', 'caution', 'negative'] as const;
export type TextRole = (typeof TEXT_ROLES)[number];

/** Which type family a token uses. */
export type FamilyRole = 'display' | 'body' | 'mono' | 'math';

/** A color as stored: OKLCH, with its sRGB hex fallback (gamut-mapped from the OKLCH value). */
export type ThemeColor = {
  /** [lightness 0 to 1, chroma 0 to 0.4, hue in degrees 0 to 360]. */
  oklch: [number, number, number];
  /** "#rrggbb": what renderers without OKLCH, and the engine itself, draw with. */
  srgb: string;
};

/** A color as written: "#rrggbb", "oklch(0.7 0.1 50)", or { oklch } (the sRGB fallback is computed). */
export type ThemeColorInput = string | { oklch: [number, number, number]; srgb?: string };

/** Type: families, a size scale in pixels at 1080p, weights, tracking in em and line heights. */
export type ThemeType = {
  /** Family names from @omni/text's bundled OFL fonts. */
  families: Record<FamilyRole, string>;
  /** The family of the small caps-like label token. */
  labelFamily: 'display' | 'body' | 'mono';
  scale: {
    display: number;
    headline: number;
    title: number;
    body: number;
    caption: number;
    label: number;
    code: number;
  };
  /** 1 to 1000, through the wght axis. `strong` is the weight of labels and emphasis. */
  weights: { display: number; headline: number; title: number; body: number; strong: number };
  /** Letter spacing in em. */
  tracking: { display: number; headline: number; title: number; body: number; label: number };
  lineHeight: { display: number; body: number };
  /** The `quote` token: which family and whether it is italic. */
  quote: { family: 'display' | 'body'; italic: boolean };
};

/** Shape: corner radii and stroke weights in pixels at 1080p, and the corner style. */
export type ThemeShape = {
  radius: { sm: number; md: number; lg: number };
  stroke: { thin: number; regular: number; bold: number };
  /** sharp: miter joins, butt caps; round: round joins and caps; pill: round, and rects default to fully rounded ends. */
  corner: 'sharp' | 'round' | 'pill';
  /** Default dash intervals for stroked shapes; [] is solid. */
  dash: number[];
};

/** Texture amounts, 0 (none) to 1 (heavy). */
export type ThemeTexture = { grain: number; paper: number; scanlines: number };

/** A spring preset, in the units of core's spring animation. */
export type ThemeSpring = { stiffness: number; damping: number; mass: number };

/** Motion language: easings, springs, durations, stagger, overshoot policy and camera behavior. */
export type ThemeMotion = {
  /** Easings for things entering, leaving, moving between places, and for emphasis. */
  easing: { enter: Easing; exit: Easing; move: Easing; emphasis: Easing };
  spring: { gentle: ThemeSpring; snappy: ThemeSpring; bouncy: ThemeSpring };
  /** Seconds. */
  duration: { fast: number; base: number; slow: number };
  /** Seconds between the items of a list or the units of a text. */
  stagger: number;
  /** none: never past the target; subtle: a small settle; playful: a visible bounce. */
  overshoot: 'none' | 'subtle' | 'playful';
  /** locked: no camera motion; drift: a slow pan or zoom; push: a steady push-in. */
  camera: 'locked' | 'drift' | 'push';
};

/** One sound of the palette: an @omni/audio preset with a gain and pitch change. */
export type ThemeSoundEntry = { preset: PresetName; gain?: number; pitch?: number };

/** The sound palette: which preset plays for each kind of moment. Roles left out use the default palette. */
export type ThemeSound = {
  /** dB applied to every sound. */
  gain?: number;
  sounds: Partial<Record<SoundRole, ThemeSoundEntry>>;
};

/** Caption style, for the `captions` node. Colors name roles of the theme. */
export type ThemeCaption = {
  mode: 'plain' | 'highlight' | 'karaoke';
  family: 'display' | 'body' | 'mono';
  /** Pixels at 1080p. */
  size: number;
  weight: number;
  color: TextRole;
  /** The role of the highlighted word. */
  highlight: TextRole;
  /** The box behind the text; "none" draws no box. */
  background: 'bg' | 'surface' | 'none';
  /** 0 to 1. */
  backgroundOpacity: number;
  /** [x, y] in pixels. */
  padding: [number, number];
  radius: number;
  /** Outline width in pixels, drawn in the `bg` color; 0 for none. */
  outline: number;
};

/** A theme as stored and handed to packs. */
export type Theme = {
  /** Lower case with hyphens, for example "clay". */
  id: string;
  name: string;
  description: string;
  mode: 'light' | 'dark';
  colors: Record<ColorRole, ThemeColor>;
  type: ThemeType;
  shape: ThemeShape;
  texture: ThemeTexture;
  motion: ThemeMotion;
  sound: ThemeSound;
  caption: ThemeCaption;
};

/** A theme as written by an author or a model. `defineTheme` fills the rest. */
export type ThemeInput = {
  /** Lower case with hyphens, for example "clay". */
  id: string;
  name: string;
  description?: string;
  /** Whether the grounds (bg, surface) are light or dark. */
  mode: 'light' | 'dark';
  /** Every role, as "#rrggbb", "oklch(l c h)" or { oklch: [l, c, h] }. */
  colors: Record<ColorRole, ThemeColorInput>;
  type: ThemeType;
  shape: ThemeShape;
  texture?: Partial<ThemeTexture>;
  motion: ThemeMotion;
  sound?: ThemeSound;
  caption?: Partial<ThemeCaption>;
};
