/**
 * Theme errors. Codes are OMNI_THEME_<NAME>; each has a fix hint and an
 * anchor in docs/agents/errors.md (a test checks both).
 */
import { type ErrorInfo, OmniError, type OmniErrorOptions } from '@omni/core';

export const THEME_ERRORS = {
  OMNI_THEME_INVALID: {
    summary:
      'A theme is malformed: a missing or mistyped field, a value out of range, or a field the schema does not have.',
    hint: 'Fix the field named in the message, or write the theme from the schema (packages/themes/schema/theme.schema.json).',
  },
  OMNI_THEME_BAD_ID: {
    summary: 'A theme id is not lower case letters, digits and hyphens.',
    hint: 'Use an id such as "clay" or "dark-blue": lower case, starting with a letter, with single hyphens.',
  },
  OMNI_THEME_BAD_COLOR: {
    summary: 'A color role is not a color this schema reads, or its OKLCH and sRGB values disagree.',
    hint: 'Write "#rrggbb", "oklch(0.7 0.1 50)" or { oklch: [l, c, h] } with l 0 to 1, c 0 to 0.4 and h in degrees; leave `srgb` out so it is computed.',
  },
  OMNI_THEME_UNKNOWN_FONT: {
    summary: 'A theme names a font family that @omni/text does not bundle, or one without Latin letters.',
    hint: 'Use Inter, Source Serif 4, JetBrains Mono, Caveat or STIX Two Math (see listFonts() in @omni/text).',
  },
  OMNI_THEME_BAD_MOTION: {
    summary:
      'A motion token is not valid: an unknown easing, a spring that cannot settle, or a duration that is not positive.',
    hint: 'Use a name from EASING_NAMES (or a cubic-bezier), a spring with positive stiffness and mass and non-negative damping, and durations in seconds.',
  },
  OMNI_THEME_BAD_SOUND: {
    summary: 'The sound palette of a theme names a role or preset that does not exist.',
    hint: 'Use roles from SOUND_ROLES and presets from PRESET_NAMES in @omni/audio.',
  },
  OMNI_THEME_CONTRAST: {
    summary: 'Text colors of a theme fail WCAG AA contrast against their background.',
    hint: 'Run checkContrast(theme) to see every failing pair, then repairContrast(theme), which moves only OKLCH lightness until each pair passes.',
  },
  OMNI_THEME_UNKNOWN: {
    summary: 'No theme with this id is registered, or a token() lookup found no such token.',
    hint: 'Use a built-in id (terminal, clay, swiss, blueprint, chalk, noir, newsroom, playful, scientific, paper), or call registerTheme(defineTheme({ ... })) first. For a token, set a theme on the composition or give token() a fallback.',
  },
  OMNI_THEME_DUPLICATE: {
    summary: 'A different theme is already registered under this id.',
    hint: 'Pick another id, or pass { replace: true } to registerTheme to swap it on purpose.',
  },
  OMNI_THEME_GENERATE_FAILED: {
    summary:
      'The model did not return a usable theme: after one repair request its answer still failed the schema or the theme checks.',
    hint: 'Read details.issues for what is still wrong, shorten or sharpen the brief, or use a stronger model. Nothing was registered.',
  },
  OMNI_THEME_NO_VISION: {
    summary: 'The model cannot read images, so a theme cannot be made from a reference image with it.',
    hint: 'Pass a vision-capable model (for example muse-ember-1.0 or a Claude model), or tell the provider with `capabilities: { vision: true }` when you know the model reads images.',
  },
  OMNI_THEME_BAD_INPUT: {
    summary: 'The brief is empty, or the reference image is not a { url } or { data, mime } an image model can read.',
    hint: 'Give a non-empty brief string, or an image as { url } (http, https or a data URL) or { data, mime: "image/png" }.',
  },
} as const satisfies Record<string, ErrorInfo>;

export type ThemeErrorCode = keyof typeof THEME_ERRORS;

/** A theme error with its catalog hint (or a more specific one). */
export function themeError(code: ThemeErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { ...options, hint: options.hint ?? THEME_ERRORS[code].hint });
}
