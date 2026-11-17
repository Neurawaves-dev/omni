# @omni/themes

Themes for Omni: one set of tokens (color roles in OKLCH with sRGB fallbacks, type, shape, texture, motion, sound palette and caption style) that every pack reads, so the same composition renders in any look.

```ts
import { defineTheme } from '@omni/themes';

const mine = defineTheme({
  id: 'mine', name: 'Mine', mode: 'dark',
  colors: { bg: '#10141c', surface: '#19202b', ink: '#f1f5f9', muted: '#a8b3c4',
            accent: { oklch: [0.8, 0.13, 210] }, accent2: 'oklch(0.82 0.15 85)',
            positive: '#4ade80', caution: '#fbbf24', negative: '#f87171', grid: '#2a3342' },
  type: { /* families, labelFamily, scale, weights, tracking, lineHeight, quote */ },
  shape: { /* radius, stroke, corner, dash */ },
  motion: { /* easing, spring, duration, stagger, overshoot, camera */ },
});   // throws the first problem; details.issues lists all of them
```

Main exports (so far):
- Types: `Theme` (stored), `ThemeInput` (as written), `ThemeColor`, `ThemeType`, `ThemeShape`, `ThemeTexture`, `ThemeMotion`, `ThemeSound`, `ThemeCaption`, `COLOR_ROLES`, `TEXT_ROLES`.
- `defineTheme(input)`, `validateTheme(input)` (every problem, never throws), `themeFontFamilies()`, `DEFAULT_CAPTION`.
- Color math: `oklchToHex`, `hexToOklch`, `parseOklch`, `oklchCss`, `contrastRatio`, `relativeLuminance`.
- Errors: `THEME_ERRORS`, `themeError`; every `OMNI_THEME_*` code is in [docs/agents/errors.md](../../docs/agents/errors.md#themes-omnithemes).
- `schema/theme.schema.json` (generated from `ThemeInput`; regenerate with `pnpm -F @omni/themes gen:schema`, a test fails when it is stale).

`src/` is browser-safe; Biome enforces it.
