# @omni/themes

A theme is one set of tokens (color roles, type, shape, texture, motion, a sound palette and a caption style) that every pack reads, so one composition renders in any look. Ten built-ins ship; a theme can be written by hand or by a model against `packages/themes/schema/theme.schema.json`. Errors: [errors.md](errors.md#themes-omnithemes).

## Use a theme
```ts
import '@omni/themes';                       // installs the resolver and registers the built-ins
const ir = composition({ id: 'demo', width: 1920, height: 1080, fps: 30, duration: 4, theme: { id: 'clay' }, children: [
  text({ text: 'Hello' }),                   // ink color and the body type token, from the theme
  rect({ width: 400, height: 200, fill: token('color.surface'), stroke: token('color.grid') }),  // radius and stroke width from the theme
] });
```
JSON scenes take `"theme": { "id": "clay" }` (an unknown id is an error at `theme.id`) and read tokens with `theme('color.accent')`. No theme on the composition means no change: frames are exactly what the same scene drew before themes existed.

## Precedence
Highest first: the node's own prop, then the theme's value, then the node type's built-in default. A theme only fills props a node left out. Code that needs a token as a value writes `token('color.accent', fallback?)` (a prop value read at evaluation) or `ctx.theme['color.accent']` in an expression.

## What each pack takes from the theme
| Node | Props set by the theme |
|---|---|
| `text` | `fill` (ink), `typeTokens` (the theme's type tokens, which `style: 'display'` etc. name), and `style: 'body'` when the node has none |
| `captions` | `style`, `typeTokens`, `mode`, `font`, `size`, `weight`, `fill`, `highlight`, `background` (with opacity), `padding`, `radius` |
| `tex` | `fill` (ink) |
| `plot.axes`, `plot.grid`, `plot.numberline` | stroke (ink, grid), label fill (muted), stroke width (thin, thin/2, regular) |
| `plot.function`, `plot.implicit` / `plot.parametric` / `plot.field` | stroke (accent / accent2 / muted), stroke width (regular, thin) |
| `geometry` | stroke and labels (ink), stroke width (regular) |
| `rect`, `ellipse`, `path`, `path.bool` | stroke width (regular), cap, join, dash; `rect` also `radius` (`shape.radius.default`) |
Paints you want from the theme are written with `token()`; the packs do not guess a fill for a shape that has none.

## Tokens (`ctx.theme`, a flat record with dotted keys)
- `theme.id|name|mode`.
- `color.<role>` (sRGB hex) and `color.<role>.oklch` ([l, c, h]); roles: bg, surface, ink, muted, accent, accent2, positive, caution, negative, grid.
- `type.family.display|body|mono|math`; `type.<style>` for display, headline, title, body, caption, label, code, quote, math (`{ font, size, weight, lineHeight, tracking?, italic? }`, sizes in px at 1080p); `type.styles` (all of them).
- `shape.radius.sm|md|lg|default`, `shape.stroke.thin|regular|bold`, `shape.corner` (sharp, round, pill), `shape.cap`, `shape.join`, `shape.dash`.
- `texture.grain|paper|scanlines` (0 to 1).
- `motion.easing.enter|exit|move|emphasis`, `motion.spring.gentle|snappy|bouncy` (`{ stiffness, damping, mass }`), `motion.duration.fast|base|slow` (s), `motion.stagger` (s), `motion.overshoot` (none, subtle, playful), `motion.camera` (locked, drift, push).
- `caption` (the captions node's props) and `sound`.
`examples/spine/themes.ts` shows motion tokens at work: entrances use `motion.easing.enter` and the duration tokens, the shapes spring with `motion.spring.bouncy`.

## Writing a theme
`defineTheme(input, { aa?: true })` checks everything and returns the stored `Theme`; it throws the first problem and lists all in `details.issues` (`validateTheme` returns them). Colors are `"#rrggbb"`, `"oklch(0.7 0.1 50)"` or `{ oklch: [l, c, h] }`; the sRGB fallback is computed with the lightness and hue kept (chroma drops when a color is outside sRGB). Fonts come from `@omni/text`'s bundled families (`themeFontFamilies()`). `registerTheme(theme)` adds it to the registry (`getTheme`, `findTheme`, `listThemes`); parallel render workers see only themes registered by a worker module, so a theme you register at run time needs `workers: 1`, or travels inline (below). `soundPalette(theme)` gives `sfx(role, at, { palette })` its palette; `toCssVariables(theme)` and `toCssText(theme)` give the studio `--omni-*` CSS variables.

## Inline themes
`theme: { id, tokens }` carries the theme definition in the composition, so no registry entry is needed and a parallel render worker gets it with the IR. `tokens` is a theme as JSON (what `defineTheme` returns, or a `ThemeInput`), and `tokens.id` must equal `id`. `themeRef(theme)` builds the reference: `composition({ ..., theme: themeRef(generated.theme) })`. The resolver validates it with `validateTheme` (contrast is reported by `checkContrast`, not enforced) and uses it instead of the registry lookup, even when the id is a built-in's. A problem is an `OMNI_THEME_*` error at `theme.tokens.<path>` in a JSON scene (`"theme": { "id": "tides", "tokens": { ... } }`) and in `prepare`. `{ id }` alone behaves as before. `token()` is a TS function prop and cannot go to workers; use the node types' themed defaults, or `theme('color.accent')` in a JSON scene.

## Generator
Both paths take an `@omni/llm` provider and a model id, return `{ theme, report }`, register nothing, and throw `OMNI_THEME_*` errors ([errors.md](errors.md#themes-omnithemes)). The theme always passes AA.
```ts
import { fakeLlm, meta } from '@omni/llm';
import { themeRef } from '@omni/themes';
import { generateTheme, themeFromReference } from '@omni/themes/generate';   // a separate entry, so @omni/themes stays free of @omni/llm
const provider = meta({ apiKey });                       // or any provider, or fakeLlm({ script }) in tests
const { theme, report } = await generateTheme({ brief: 'A calm lesson on tides, for teenagers' }, { provider, model: 'muse-ember-1.0' });
const ref = await themeFromReference({ image: { url } /* or { data, mime: 'image/png' } */ }, { provider, model: 'muse-ember-1.0' });
composition({ /* ... */ theme: themeRef(theme) });       // renders in 1 or N workers
```
- `generateTheme({ brief, id?, name? }, { provider, model, effort?, maxOutputTokens?, temperature?, seed?, signal? })` sends the theme schema (`generatorSchema()`: `schema/theme.schema.json` with fonts limited to the bundled families and a pattern on the id) as structured output.
- `themeFromReference({ image, note?, id?, name? }, options)` sends the image as a media part to a vision model (`provider.capabilities(model).vision`; otherwise `OMNI_THEME_NO_VISION` and no call). The model fills a small description (`referenceSchema()`): palette (bg, ink and accent required, the rest optional), type mood per display and body (category serif, sans, mono or handwriting; weight; tracking; a recognised typeface name), shape, texture and a motion feel (calm, brisk, bouncy, stepped, cinematic, precise) with a camera. Plain code maps it to tokens: colors as given, missing roles derived from the others (surface and grid by lightness, muted between ink and bg, accent2 by hue, status colors at fixed hues), fonts from the bundled families by name or else the category (serif Source Serif 4, sans Inter, mono JetBrains Mono, handwriting Caveat), motion from the feel's preset. The same description always gives the same theme.
- Checks and repair, for both: the answer is parsed and checked against the schema, then `validateTheme` (a font, a color, an easing). Any problem gets one repair request that lists each by path (the image is sent again); a second failure is `OMNI_THEME_GENERATE_FAILED` with `details.issues`. Contrast is repaired locally with `repairContrast` (no model call).
- `report`: `attempts` (1 or 2), `contrastFailures` (pairs under AA before repair), `contrastChanges` (role, from, to lightness), `notes` (one sentence per repair or font substitution), and `usage`, `cost`, `model`, `provider` summed over both calls.
- Provider errors (`OMNI_LLM_*`) pass through unchanged. Tests use `fakeLlm` only; the CLI command `omni theme new` is T19b.

## Contrast
`checkContrast(theme)` measures WCAG 2.x ratios: ink and muted on bg and surface (and the caption text) need 4.5; accent, accent2, positive, caution and negative on both grounds (and the highlighted caption word) need 3. A caption box is checked as its opaque role color; grid lines are not text. `repairContrast(theme)` moves only OKLCH lightness, the least that passes for each failing text role; if one role cannot read on both grounds, the surface moves to the bg's luminance first. A passing theme comes back unchanged. All ten built-ins pass (`defineTheme(..., { aa: true })`).

## Built-ins
| id | look |
|---|---|
| terminal | phosphor green and amber on near-black, all JetBrains Mono, sharp corners, scanlines, stepped and instant motion |
| clay | cream paper, Source Serif 4 over Inter, terracotta accent with sage, soft corners, calm easing |
| swiss | white, very heavy tight Inter, one red accent, no rounding, thick rules, fast exponential motion |
| blueprint | white and cyan hairlines on drafting blue, light mono lettering, dashed strokes, slow push-in |
| chalk | slate-green board, handwritten Caveat, chalk yellow and blue, thick rounded strokes, dust, small overshoot |
| noir | near-black, thin serif display, heavy grain, crimson and gold, long cinematic eases |
| newsroom | navy broadcast, heavy Inter headlines over serif text, red and gold, thick bars, brisk motion |
| playful | butter yellow, black-weight Inter, hot pink and violet, pill shapes, springs that bounce |
| scientific | white, Inter headings over serif text, color-blind-safe palette, thin strokes, even sine motion |
| paper | warm off-white, serif in blue-black ink with a red pen, typewriter labels, ruled grid, paper texture |

## Texture and the gallery
`themeBackdrop({ width, height })` (first child) draws the bg and the paper texture; `themeOverlay` (last child) draws scanlines and grain. Grain is a CPU-heavy effect (about 0.35 s a frame on the CPU raster).
`examples/spine/themes.ts` is the gallery scene (`themeScene(id)`, and one named export per theme). Stills: `pnpm omni render examples/spine/themes.ts --export clay -o out/clay-%05d.png --frames 100-100 --workers 1`, then scale to 1280 wide; the ten committed stills are in `examples/gallery/themes/`. Golden hashes for clay and terminal are in `examples/test/golden/`.

## Known limits
`token()` is a TS expression prop, so a composition that uses it cannot render in worker threads (use `workers: 1`). `findMissingGlyphs` reads a text node's own props, so it checks Inter for a node that takes its font from the theme. The live package's scene theme (`scene.theme.accent`) is a separate, older record.
