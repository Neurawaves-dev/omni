# @omni/text

Text for every script, shaped by CanvasKit's Paragraph (HarfBuzz, ICU bidi and line breaking). Importing the package registers a `text` node type in `@omni/core` and its drawer in `@omni/render`, points the font library at the committed fonts, and adds the package to render's worker modules, so `render(ir, { workers: n })` draws text from an in-memory composition.

```ts
import { composition, tween } from '@omni/core';
import { findMissingGlyphs, measureText, text, textReady } from '@omni/text';

const title = text({
  id: 'title',
  text: 'Motion that lands on every word',
  style: 'display',                       // a type token: display, headline, body, code, arabic, ...
  fill: '#f8fafc', width: 1600, align: 'center', x: 960, y: 240,
  kinetic: { by: 'word', from: { opacity: 0, y: 48 }, stagger: 0.4 },
  progress: tween(0, 1, { duration: 1.5 }),
});
const arabic = text({ text: 'حركة تنطق مع كل كلمة', font: 'Noto Naskh Arabic', size: 88,
  kinetic: { by: 'grapheme' }, progress: tween(0, 1, { start: 1, duration: 2 }) });   // masked, never split
const card = text({ text: 'However long the copy', width: 600, height: 200, fit: 'shrink', size: 120 });
const curve = text({ text: 'along a curve', font: 'Caveat', path: 'M0 0 C 200 -120, 400 -120, 600 0' });

await textReady();                         // only for evaluate()/measureText() outside a renderer
measureText({ text: 'Box me', style: 'title', width: 400 }).box;
findMissingGlyphs(title);                  // [] or OMNI_TEXT_MISSING_GLYPH issues
```

Main exports:
- Nodes: `text`, `TEXT_NODE_TYPE`, `TEXT_PROPS`, `measureText`, `textData`, `TEXT_DRAWER`.
- Fonts: `listFonts`, `registerFont`, `fontLibrary`, `FONT_MANIFEST`, `readSfnt`, `FONTS_DIR`.
- Styles: `TYPE_TOKENS`, `BASE_STYLE`, `resolveStyle`, `resolveToken`.
- Engine: `textReady`, `currentEngine`, `engineFor`, `TextEngine` (paragraph cache, `stats`, `dispose`).
- Units and kinetics: `unitRanges`, `unitGeometry`, `unitPoses`, `parseKinetic`, `poseMatrix`; segmentation helpers (`graphemeBoundaries`, `hasJoiningScript`, `JOINING_SCRIPTS`).
- Checks: `findMissingGlyphs`, `findMissingGlyphsIn`; errors: `TEXT_ERRORS`, `textError`.

Fonts: 15 OFL families in `fonts/` (Inter, Source Serif 4, JetBrains Mono, Noto Naskh Arabic, Noto Kufi Arabic, Caveat, STIX Two Math and eight Noto fallbacks), 14.4 MiB, each with its `OFL.txt`; `fonts/manifest.json` pins sizes, SHA-256, axes and source URLs.

Scripts:
- `pnpm -F @omni/text fonts:verify` (add `--remote` to re-download sources) and `fonts:manifest` to rebuild the manifest.
- `pnpm -F @omni/text parity:arabic`: CanvasKit against headless Chromium by SSIM, through `@omni/parity`, written to `out/parity/`.
- `node packages/text/scripts/sheet.ts <module.ts> <out.png> [frames] [--full]`: a quick frame sheet.

Browsers: `@omni/text/browser` (the `browser` export condition of `@omni/text`) has the same API plus `loadFonts({ baseUrl, families? })`, which fetches font files from a copy of `fonts/` and checks their SHA-256 (`FetchFontSource`).

`src/` is browser-safe except `index.ts` (Node entry), `fonts/node-source.ts` and `fonts/verify.ts`; Biome enforces it.

Themes: under a theme the `text` node takes its fill from `color.ink`, resolves `style` names against the theme's own type tokens (the `typeTokens` prop) and uses its `body` style when none is set ([docs/agents/themes.md](../../docs/agents/themes.md)).

Docs: [docs/agents/text.md](../../docs/agents/text.md) and [docs/agents/errors.md](../../docs/agents/errors.md#text-omnitext).
