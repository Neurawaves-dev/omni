/**
 * The @omni/text API shared by the Node entry (index.ts) and the browser
 * entry (browser.ts): everything except where font files come from. Each
 * entry registers the `text` node type and its drawer when imported, and
 * sets the font source (Node: the committed files; browsers: fetched files).
 */
import { registerNodeType } from '@omni/core';
import { registerCustomDrawer } from '@omni/render';
import { TEXT_DRAWER } from './draw.ts';
import { type FontFamily, fontLibrary, type RegisterFontInput } from './fonts/library.ts';
import { TEXT_NODE_TYPE } from './node-type.ts';

let registered = false;

/** Register the `text` node type in core's default registry and its drawer in render's (once). */
export function registerText(): void {
  if (registered) return;
  registered = true;
  registerNodeType(TEXT_NODE_TYPE);
  registerCustomDrawer(TEXT_DRAWER);
}

/** Register a font at runtime under its own family name (or `family`). */
export function registerFont(input: RegisterFontInput): FontFamily {
  return fontLibrary.register(input);
}

/** Every family the engine can use: name, role, scripts, faces and axes. */
export function listFonts(): FontFamily[] {
  return fontLibrary.list();
}

export { type ContentSpan, resolveContent, type SpanInput, type TextContent } from './content.ts';
export { TEXT_DRAWER } from './draw.ts';
export {
  currentEngine,
  engineFor,
  type ParagraphMetrics,
  type PathMeasure,
  TextEngine,
  type TextEngineOptions,
  type TextEngineStats,
  type TextReadyOptions,
  textReady,
} from './engine.ts';
export { TEXT_ERRORS, type TextErrorCode, textError } from './errors.ts';
export { type FitMode, type FitRequest, type FitResult, fitScale } from './fit.ts';
export {
  type FontFace,
  type FontFamily,
  FontLibrary,
  type FontSource,
  fontLibrary,
  type RegisterFontInput,
} from './fonts/library.ts';
export {
  FONT_MANIFEST,
  type FontManifest,
  type FontRole,
  type ManifestFace,
  type ManifestFamily,
} from './fonts/manifest.ts';
export { type FontAxis, readSfnt, type SfntInfo } from './fonts/sfnt.ts';
export {
  isRest,
  type KineticInput,
  type KineticSpec,
  type Pose,
  parseKinetic,
  poseMatrix,
  REST,
  type UnitOrder,
  unitPoses,
  unitProgress,
  unitRanks,
} from './kinetic.ts';
export { textData } from './layout.ts';
export { findMissingGlyphs, findMissingGlyphsIn, type MissingGlyphIssue } from './missing.ts';
export {
  measureText,
  TEXT_NODE_TYPE,
  TEXT_PROPS,
  type TextInput,
  type TextMeasure,
  text,
} from './node-type.ts';
export type { TextDrawMode, TextMaskEntry, TextOpData, TextStroke, TextUnitDraw } from './op-data.ts';
export {
  type GlyphRun,
  type LineBox,
  type ParagraphSpec,
  type ShapedParagraph,
  type SpanSpec,
  specText,
  type TextAlignName,
} from './paragraph.ts';
export { type PathAlign, type PathPlacement, placeOnPath } from './path-text.ts';
export {
  detectDirection,
  graphemeBoundaries,
  hasJoiningScript,
  isBlank,
  JOINING_SCRIPTS,
  joinsAcross,
  wordSegments,
} from './segment.ts';
export {
  BASE_STYLE,
  checkToken,
  mergeTokens,
  resolveStyle,
  resolveToken,
  type SpanStyle,
  type TextStyleToken,
  TYPE_TOKENS,
} from './style.ts';
export { UNIT_KINDS, type UnitGeometry, type UnitKind, type UnitPart, unitGeometry, unitRanges } from './units.ts';
