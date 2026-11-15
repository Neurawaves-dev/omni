/**
 * @omni/text: curated OFL fonts, a paragraph wrapper over CanvasKit
 * (SkParagraph: HarfBuzz shaping, ICU bidi and line breaking), type style
 * tokens, kinetic units (graphemes, words, lines), cluster-safe mask reveals
 * for joined scripts, auto-fit, text on a path, animatable variable axes and
 * missing-glyph checks.
 *
 * Importing this module registers the `text` node type in @omni/core's
 * default registry and its drawer in @omni/render's, points the font
 * library at the committed font files, and adds this module to the render
 * worker modules, so parallel renders draw text too. This is the Node entry;
 * browsers get browser.ts (the "browser" export condition, or
 * @omni/text/browser).
 */
import { registerWorkerModule } from '@omni/render';
import { registerText } from './api.ts';
import { fontLibrary } from './fonts/library.ts';
import { nodeFontSource } from './fonts/node-source.ts';

fontLibrary.setSource(nodeFontSource);
registerText();
registerWorkerModule(import.meta.url);

export * from './api.ts';
export { FONTS_DIR, nodeFontSource } from './fonts/node-source.ts';
