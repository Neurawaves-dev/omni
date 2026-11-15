/**
 * Text errors. Codes are OMNI_TEXT_<NAME>; each has a fix hint and an anchor
 * in docs/agents/errors.md (a test checks both).
 */
import { type ErrorInfo, OmniError, type OmniErrorOptions } from '@omni/core';

export const TEXT_ERRORS = {
  OMNI_TEXT_NOT_READY: {
    summary: 'Text was evaluated before CanvasKit and the fonts were ready in this thread.',
    hint: 'Call `await textReady()` before evaluate(), or render through createFrameRenderer/omni render, which load CanvasKit first.',
  },
  OMNI_TEXT_UNKNOWN_FONT: {
    summary: 'A style names a font family that is neither in the curated set nor registered.',
    hint: 'Use a family from listFonts() (for example "Inter", "Noto Naskh Arabic"), or registerFont() your own OFL font first.',
  },
  OMNI_TEXT_FONT_LOAD: {
    summary: 'A font file could not be read or decoded, or its bytes do not match the manifest SHA-256.',
    hint: 'Restore packages/text/fonts from git and run `pnpm -F @omni/text fonts:verify`; for registerFont(), pass TTF, OTF or WOFF2 bytes.',
  },
  OMNI_TEXT_FONT_CONFLICT: {
    summary: 'registerFont() got a different font for a family and style that already has one.',
    hint: 'Register each family and style once, or give the new font its own family name.',
  },
  OMNI_TEXT_BAD_STYLE: {
    summary:
      'A text prop has an invalid value: an unknown style token, a malformed span, kinetic spec, fit or feature list.',
    hint: 'Check the prop named in the message against docs/agents/text.md.',
  },
  OMNI_TEXT_BAD_PATH: {
    summary: 'The path for text on a path is not valid SVG path data, or has no length.',
    hint: 'Give `path` SVG path data with at least one segment, for example "M0 0 C 200 -100, 400 100, 600 0".',
  },
  OMNI_TEXT_MISSING_GLYPH: {
    summary: 'Some characters have no glyph in any font of the fallback chain, so they would draw as empty boxes.',
    hint: "Pick a font that covers the script (listFonts() shows each family's scripts), add one to `fallback`, or registerFont() one that does.",
  },
  OMNI_TEXT_FONT_NOT_FETCHED: {
    summary: 'In a browser, a paragraph needs a font family whose files were not fetched yet.',
    hint: 'Call `await loadFonts({ baseUrl })` before rendering; pass `families` to fetch fewer, but include every family a style or fallback chain names.',
  },
} as const satisfies Record<string, ErrorInfo>;

export type TextErrorCode = keyof typeof TEXT_ERRORS;

/** A text error with its catalog hint (or a more specific one). */
export function textError(code: TextErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { ...options, hint: options.hint ?? TEXT_ERRORS[code].hint });
}
