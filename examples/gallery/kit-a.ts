/**
 * Shared helpers of the first four gallery examples (T34a): reading a built-in
 * theme's tokens, the settings the fake voice narrates with, and finding a
 * spoken word. Nothing here draws; every scene builds its own nodes.
 */
import type { Easing } from '@omni/core';
import type { NarrationData } from '@omni/speech';
import { getTheme, soundPalette, tokensOf } from '@omni/themes';

export type Look = ReturnType<typeof look>;

/**
 * A built-in theme's tokens as plain values. Scenes pass `theme: { id }` to the composition (so every pack takes
 * its defaults from it) and read the same tokens here for the colors, easings and durations they set by hand.
 */
export function look(id: string) {
  const theme = getTheme(id);
  const tokens = tokensOf(theme);
  const color = (role: string): string => tokens[`color.${role}`] as string;
  return {
    id,
    theme,
    tokens,
    color,
    /** `#rrggbb` plus an alpha from 0 to 1. */
    alpha: (role: string, a: number): string =>
      `${color(role)}${Math.round(Math.min(1, Math.max(0, a)) * 255)
        .toString(16)
        .padStart(2, '0')}`,
    easing: (name: 'enter' | 'exit' | 'move' | 'emphasis'): Easing => tokens[`motion.easing.${name}`] as Easing,
    duration: (name: 'fast' | 'base' | 'slow'): number => tokens[`motion.duration.${name}`] as number,
    stagger: tokens['motion.stagger'] as number,
    spring: (name: 'gentle' | 'snappy' | 'bouncy') =>
      tokens[`motion.spring.${name}`] as { stiffness: number; damping: number; mass: number },
    palette: soundPalette(theme),
  };
}

/** The fake voice's settings for each narrated example: the committed WAV and JSON are what these produce. */
export const NARRATION_RATE = 16_000;
export const NARRATIONS = {
  quadratic: { lang: 'en', voice: 'narrator', speed: 1.25 },
  'triangle-ar': { lang: 'ar', voice: 'narrator-ar', speed: 1.1 },
  'vertical-short': { lang: 'en', voice: 'narrator', speed: 1.2 },
} as const;

/** The anchor id of the first word with this text (letters and digits only, lower case) at or after word `from`. */
export function wordAnchor(n: NarrationData, from: number, text: string): string {
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const index = n.words.findIndex((w, i) => i >= from && plain(w.text) === plain(text));
  if (index < 0) throw new Error(`No word "${text}" at or after word ${from} of the narration.`);
  return `word-${index}`;
}
