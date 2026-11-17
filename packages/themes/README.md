# @omni/themes

Themes for Omni: one set of tokens (color roles in OKLCH with sRGB fallbacks, type, shape, texture, motion, a sound palette and a caption style) that every pack reads, so the same composition renders in any look. Ten built-ins ship: terminal, clay, swiss, blueprint, chalk, noir, newsroom, playful, scientific and paper. All pass WCAG AA.

```ts
import { composition, rect } from '@omni/core';
import { defineTheme, repairContrast, token } from '@omni/themes';   // importing installs the theme resolver and the built-ins
import { text } from '@omni/text';

const ir = composition({ id: 'demo', width: 1920, height: 1080, fps: 30, duration: 4, theme: { id: 'clay' }, children: [
  text({ text: 'Hello' }),                                  // ink color and the body type token, from the theme
  rect({ width: 400, height: 200, fill: token('color.surface') }),   // radius and stroke width from the theme
] });

const mine = defineTheme({ id: 'mine', name: 'Mine', mode: 'dark', colors: { /* ten roles */ }, type: {}, shape: {}, motion: {} });
const fixed = repairContrast(mine).theme;     // moves only OKLCH lightness, until every text pair passes
```

Main exports:
- Types: `Theme` (stored), `ThemeInput` (as written), `COLOR_ROLES`, `TEXT_ROLES`; `schema/theme.schema.json` is generated from `ThemeInput` (`pnpm -F @omni/themes gen:schema`; a test fails when it is stale).
- Writing: `defineTheme(input, { aa? })` (throws the first problem, `details.issues` lists all), `validateTheme` (never throws), `themeFontFamilies`.
- Contrast: `checkContrast`, `assertContrast`, `repairContrast`, `contrastPairs`, `contrastRatio`, `relativeLuminance`.
- Registry: `registerTheme`, `getTheme`, `findTheme`, `hasTheme`, `listThemes`, `themeIds`, `BUILTIN_THEMES`, and each built-in by name.
- Tokens: `themeTokens(theme)` (the flat record behind `ctx.theme`), `typeStyles`, `captionProps`, `token(key, fallback?)`, `soundPalette(theme)` for `sfx(..., { palette })`.
- Looks: `themeBackdrop` and `themeOverlay` (bg, paper texture, scanlines, grain as nodes), `toCssVariables` and `toCssText` for the studio.
- Colors: `oklchToHex`, `hexToOklch`, `parseOklch`, `oklchCss`.
- Generator, from `@omni/themes/generate` (a separate entry, so the main entry stays free of `@omni/llm`): `generateTheme({ brief }, { provider, model })` and `themeFromReference({ image }, { provider, model })` (an `@omni/llm` provider; both return `{ theme, report }` with a valid AA theme), `generatorSchema`, `referenceSchema`.
- Inline themes: `themeRef(theme)` for `composition({ theme })` (`theme: { id, tokens }` carries the theme into parallel workers), `inlineTheme`, `checkInlineTheme`.
- Errors: `THEME_ERRORS`, `themeError` (`OMNI_THEME_*`, listed in [errors.md](../../docs/agents/errors.md#themes-omnithemes)).

How packs use it: `@omni/core` lets a node type declare `themeDefaults(theme)` (`themedProps` builds one); `text`, `captions`, the math nodes and the core shapes (and `path.bool`) do. A node's own prop wins, and a composition with no theme is unchanged. The gallery is `examples/spine/themes.ts`, with ten stills in `examples/gallery/themes/`.

`src/` is browser-safe; Biome enforces it.

Docs: [docs/agents/themes.md](../../docs/agents/themes.md).
