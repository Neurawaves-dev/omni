/**
 * @omni/themes: the theme token schema, a validator, `defineTheme`, WCAG
 * contrast checks with lightness-only repair, a registry that hands tokens to
 * every pack, and CSS variables for the studio.
 *
 * Importing this module installs the theme resolver in @omni/core's default
 * registry (`installThemes(registry)` for another one) and adds itself to the
 * render worker modules, so a composition's `theme: { id }` resolves to tokens
 * in parallel renders too. Browser-safe.
 */
import { defaultRegistry, type NodeTypeRegistry } from '@omni/core';
import { registerWorkerModule } from '@omni/render';
import { BUILTIN_THEMES } from './builtin/index.ts';
import { registerTheme, resolveThemeTokens } from './registry.ts';

/** Install the theme resolver in `registry`, so compositions in it can name a theme. */
export function installThemes(registry: NodeTypeRegistry = defaultRegistry): void {
  registry.setThemeResolver(resolveThemeTokens);
}

for (const theme of BUILTIN_THEMES) registerTheme(theme);
installThemes(defaultRegistry);
registerWorkerModule(import.meta.url);

export { type BackdropInput, themeBackdrop, themeOverlay } from './backdrop.ts';
export {
  BUILTIN_THEME_IDS,
  BUILTIN_THEMES,
  blueprint,
  chalk,
  clay,
  newsroom,
  noir,
  paper,
  playful,
  scientific,
  swiss,
  terminal,
} from './builtin/index.ts';
export {
  AA_BODY,
  AA_LARGE,
  assertContrast,
  type ContrastPair,
  type ContrastReport,
  type ContrastResult,
  checkContrast,
  contrastPairs,
  type LightnessChange,
  type RepairResult,
  repairContrast,
} from './contrast.ts';
export { cssFontStack, toCssText, toCssVariables } from './css.ts';
export { type DefineOptions, defineTheme, throwIssues } from './define.ts';
export { THEME_ERRORS, type ThemeErrorCode, themeError } from './errors.ts';
export type { ModelOptions } from './generate/ask.ts';
export {
  type GeneratedTheme,
  type GenerateInput,
  type GenerationReport,
  generateTheme,
  generatorSchema,
} from './generate/brief.ts';
export { type ReferenceImage, type ReferenceInput, referenceSchema, themeFromReference } from './generate/reference.ts';
export { checkInlineTheme, inlineTheme, themeRef } from './inline.ts';
export {
  contrastRatio,
  hexToOklch,
  isHex,
  type Oklch,
  oklchCss,
  oklchToHex,
  parseOklch,
  relativeLuminance,
} from './oklch.ts';
export {
  findTheme,
  getTheme,
  hasTheme,
  listThemes,
  type RegisterOptions,
  registerTheme,
  resolveThemeTokens,
  themeIds,
  tokensOf,
} from './registry.ts';
export { soundPalette } from './sound.ts';
export { token } from './token.ts';
export {
  captionProps,
  TYPE_STYLE_NAMES,
  type TypeStyle,
  type TypeStyleName,
  themeTokens,
  typeStyles,
} from './tokens.ts';
export * from './types.ts';
export { DEFAULT_CAPTION, type ThemeValidation, themeFontFamilies, validateTheme } from './validate.ts';
