/**
 * @omni/themes: the theme token schema, a validator, `defineTheme`, WCAG
 * contrast checks with lightness-only repair, ten built-in themes, a registry
 * that hands tokens to every pack, and CSS variables for the studio.
 * Browser-safe.
 */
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
export { type DefineOptions, defineTheme, throwIssues } from './define.ts';
export { THEME_ERRORS, type ThemeErrorCode, themeError } from './errors.ts';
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
export * from './types.ts';
export { DEFAULT_CAPTION, type ThemeValidation, themeFontFamilies, validateTheme } from './validate.ts';
