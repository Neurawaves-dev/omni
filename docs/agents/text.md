# @omni/text

Shaped text for every script: a `text` node type, curated OFL fonts, style tokens, kinetic units (graphemes, words, lines), cluster-safe reveals for joined scripts, auto-fit, text on a path, animatable variable axes and missing-glyph checks. Shaping is CanvasKit's Paragraph (SkParagraph: HarfBuzz, ICU bidi and line breaking). Errors: [errors.md](errors.md#text-omnitext). Drawing rules: [render.md](render.md).

## Quick start
```ts
import { composition, tween } from '@omni/core';
import { text } from '@omni/text';   // importing registers the node type and its drawer
export default composition({ id: 'title', width: 1920, height: 1080, fps: 30, duration: 4, children: [
  text({ id: 'head', text: 'Motion that lands', style: 'display', fill: '#fff', x: 960, y: 300,
    kinetic: { by: 'word', from: { opacity: 0, y: 40 } }, progress: tween(0, 1, { duration: 1.2 }) }),
  text({ id: 'ar', text: 'حركة تنطق مع كل كلمة', style: 'arabic', size: 88, fill: '#fde68a', x: 960, y: 480,
    kinetic: { by: 'grapheme' }, progress: tween(0, 1, { start: 1, duration: 2 }) }),
] });
```
`omni render` and `createFrameRenderer` need nothing else. Plain `evaluate()`, `measureText()` and `findMissingGlyphs()` need `await textReady()` once per thread (`OMNI_TEXT_NOT_READY` otherwise), because shaping happens during evaluation.

## Fonts (`packages/text/fonts/`)
| family | role | axes |
|---|---|---|
| Inter (+ italic) | sans | opsz 14-32, wght 100-900 |
| Source Serif 4 (+ italic) | serif | wght 200-900, opsz 8-60 |
| JetBrains Mono (+ italic) | mono | wght 100-800 |
| Noto Naskh Arabic | Arabic naskh | wght 400-700 |
| Noto Kufi Arabic | Arabic kufi | wght 100-900 |
| Caveat | handwritten | wght 400-700 |
| STIX Two Math | math | static |
| Noto Sans, Sans Arabic, Sans Hebrew, Sans Devanagari, Sans Math, Sans Symbols, Sans Symbols 2, Emoji | fallback chain, in that order | wght (and wdth for the Sans) |

- 15 families, 18 files, 14.4 MiB, all OFL-1.1 from one pinned google/fonts commit, unmodified (renamed without brackets). `fonts/manifest.json` records each file's size, SHA-256, axes, OS/2 weight, italic bit and source URL, and each family's license file.
- `pnpm -F @omni/text fonts:verify` checks files, hashes, names and axes against the manifest (`--remote` also re-downloads every source); a test runs the same check. Node reads a family's files the first time a paragraph needs it and checks their SHA-256.
- Names match the names inside the files and are case-insensitive. `listFonts()` lists families; `registerFont({ data, family? })` adds your own. No CJK font is bundled (too large); `findMissingGlyphs` reports it.
- Fallback is the explicit chain only: a style's `font` families, then `fallback` (default: the chain above; `[]` for none). CanvasKit's own fallback stays off, so frames never depend on which fonts happen to be loaded.

## The `text` node
- Content: `text` (newlines break lines) or `spans: [{ text, ...style fields, style?, fill? }]` for rich text.
- Style: `style` (a token name or object), `font` (family or list), `fallback`, `size` (px), `weight`, `italic`, `stretch`, `opticalSize`, `axes`, `features` (OpenType, `{ tnum: 1, liga: 0 }`), `lineHeight` (multiple of size), `letterSpacing`, `wordSpacing` (px), `locale`. Null means "from the token".
- Paint: `fill` (color or gradient in local coordinates; default black; null for none), `stroke`, `strokeWidth`, `strokeJoin`.
- Box: `width` (wrap width; null for no wrapping), `height`, `align` (start, end, left, right, center, justify), `valign` (in the box when `height` is set), `direction` (auto from the first strong letter, ltr, rtl), `maxLines`, `ellipsis`.
- Placement: `anchorX`, `anchorY` place the local origin in the box (default 0.5, 0.5: centered, like rect). Common props (x, y, rotation, scale, opacity, blend, ...) apply as on every node.
- Animatable numbers: size, weight, stretch, opticalSize, letterSpacing, wordSpacing, lineHeight, width, height, pathOffset, progress. JSON props (style, spans, kinetic, axes, features) switch at keyframes.
- Tokens (`TYPE_TOKENS`): display, headline, title, body, caption, label, code, serif, quote, hand, arabic, arabic-display, math. A token sets font, size, weight, italic, lineHeight, tracking (em), features or fallback. A theme's own tokens (the `typeTokens` prop, which a theme sets to `type.styles`) shadow the built-ins of the same name, so `style: 'display'` is the theme's display; see [themes.md](themes.md). Without a theme the text node is unchanged.

## Kinetic units
`kinetic: { by, from, to, stagger, easing, order, origin, mode }` plus `progress` (0 to 1, any animation).
- `by`: `grapheme`, `word` or `line`, taken from the shaped paragraph. Units cut only at boundaries that are grapheme boundaries and that no glyph cluster spans (ligatures stay whole). Spaces ride with the unit before them; punctuation stays with its word; scripts without spaces split by ICU words.
- `from` (default `{ opacity: 0 }`) and `to` (default at rest) are poses: `opacity, x, y, scale, rotation`. Fields left out of a given pose are at rest.
- `stagger`: delay between units as a fraction of one unit's time (0 together, 1 one after another; default 0.25). `easing` (default cubic-out) shapes each unit. `order`: forward (reading order), reverse, center, edges. `origin`: pivot at the unit's center or its baseline middle.
- Joined scripts (Arabic, Syriac, N'Ko, Mongolian, ... and the headline scripts Devanagari, Bengali, Gurmukhi): per-grapheme effects reveal through a mask over the one shaped run (P12). Every run is drawn once; mask rects come from the paragraph's range rects, so their edges sit on cluster boundaries; only opacity applies. `mode: 'mask'` forces this for any script and unit. Word and line units of joined scripts move whole (joins never cross a space).
- Draw modes in the op (`op.data.mode`): `static`; `units` (each unit's glyphs under its matrix, a unit fading as one layer); `clip` (one draw clipped to fully revealed units); `mask` (one draw into a layer, masked by each unit's rects at its opacity, added with Plus so shared edges leave no seam); `path`. Progress 1 at rest gives exactly the static pixels; nothing visible emits no op.

## Auto-fit, paths, variable axes
- `fit: 'shrink' | 'fill'` with `width` and `height`: binary search (16 steps) on the size, rounded down to 1/64 px. A size fits when the paragraph is no taller than the box, no word is wider than it and `maxLines` does not cut it. `shrink` never exceeds `size`; `fill` grows up to `maxSize` (default the box height). `minSize` (8) is the floor; `op.data.overflow` says it still did not fit. Results are memoized per spec and box, so an animated box refits each frame.
- `path: 'M...'`: glyphs on SVG path data in local coordinates (ContourMeasure); each glyph's advance midpoint sits on the path, turned to the tangent; glyphs past the ends hide. `pathOffset` (px, animatable) and `pathAlign` (start, center, end). Kinetic poses act in the tangent frame (x along, y across). Newlines become spaces.
- Variable axes: CanvasKit 0.42's Paragraph applies font variations (TextStyle.fontVariations), so axes work on any paragraph, wrapped or not. `weight` drives `wght` (Omni never fakes bold), `stretch` drives `wdth`, `opticalSize` drives `opsz` (default: the size in px, as CSS `font-optical-sizing: auto`), `axes` sets others.

## Missing glyphs
`findMissingGlyphs(node)` (IR node or builder spec) and `findMissingGlyphsIn(ir)` check every character of every known text value against the cmap of each font in the chain (glyph id 0 is missing), skipping spaces, controls and joiners. Each issue: `code: 'OMNI_TEXT_MISSING_GLYPH'`, `severity`, `nodeId`, `missing`, `codepoints`, `ranges`, `fonts`, `message`, `hint`, `docAnchor`, `path`. T17 turns them into checks.

## Engine, cache and memory
- One `TextEngine` per CanvasKit instance (per thread): a TypefaceFontProvider, a FontCollection and an LRU of shaped paragraphs (default 256) keyed by the canonical JSON of the spec (text, styles, alignment, width). Emit shapes through it and the drawer reads from it (or reshapes from `op.data.spec`).
- Glyphs draw with `drawGlyphs` and fonts set as SkParagraph sets them (subpixel, slight hinting, the italic slant for families without an italic face): tests show the pixels equal `drawParagraph` exactly.
- Every CanvasKit object is deleted: paragraphs and fonts on eviction or `engine.dispose()`, blobs, clip paths and run typefaces after each draw. A test renders 3,600 distinct paragraphs and the WASM heap stays flat.
- Measured on the dev machine: a paragraph builds in 0.15 to 0.3 ms; the reference scene draws 1080p frames in 15 ms mean (p95 24 ms); the first frame of a run loads fonts (about 250 ms).

## Measurement and inspection
`measureText(input)` lays out text without a composition (constant props; animations use their first value) and returns `{ box, ink, size, lines, overflow, data }`. The FrameState op carries the same `data`: `spec`, `origin`, `box`, `ink` (bounds of every pixel it can touch, used for culling and layers), `size`, `fills`, `stroke`, `mode`, units or mask entries.

## Parity with Chromium
`pnpm -F @omni/text parity:arabic` compares CanvasKit with headless Chromium (one browser, private profile, the same font files through @font-face) by SSIM on aligned crops, through the shared harness [`@omni/parity`](../../packages/parity/README.md): the reference Arabic and mixed-direction lines black on white, and frame 239 of `examples/spine/type.ts`, where Chromium sets the Arabic node's text (font, size, color, position) over the same frame drawn without it. Chromium 156: Arabic line 0.9915, mixed line 0.9877, scene crop 0.9834, all at zero shift (the same with the shared harness in T5). Results and images go to `out/parity/`.

## In browsers
`@omni/text/browser` (what bundlers pick for `@omni/text` under the `browser` condition) registers the node type and drawer as the Node entry does, but font files come over HTTP: serve a copy of `packages/text/fonts/` and `await loadFonts({ baseUrl })` before rendering. It fetches every curated family (18 files, 14.4 MiB) unless `families` says fewer, checks each file's SHA-256 with SubtleCrypto, and installs a `FetchFontSource` as the library's source. Shaping reads bytes synchronously, so a family that was not fetched throws `OMNI_TEXT_FONT_NOT_FETCHED`; styles name their whole fallback chain, so most text needs most families. Text renders in the browser exactly as in Node on the raster backend ([render.md](render.md#browser)).

## Limits
- Decorations (underline), text shadows and per-unit colors are not drawn yet. Static fonts without a `wght` axis draw their regular face at every weight.
