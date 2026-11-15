# @omni/math: TeX, term morphs, geometry, plots

`import '@omni/math'` registers nine node types in core's default registry and adds the package to the render worker modules. Every node emits plain `path` and `ellipse` ops, so no drawer is involved and browsers draw them byte for byte as Node does. Errors: [errors.md](errors.md#math-omnimath). Reference scene: `examples/spine/math.ts`.

## Quick start
```ts
import { composition, tween } from '@omni/core';
import { axes, geometry, plotFunction, tex, texSteps } from '@omni/math';
const P = { x: 960, y: 300, width: 600, height: 360, xRange: [-3, 3], yRange: [-2, 2] };
export default composition({ id: 'm', width: 1280, height: 720, fps: 30, duration: 6, children: [
  tex({ id: 'eq', x: 320, y: 120, size: 44, fill: '#fff', colors: { a: '#f97316' },
    tex: texSteps(['{{a: a}}x^2 = {{b: b}}', 'x^2 = \\frac{{{b: b}}}{{{a: a}}}'], { start: 1, morph: 1 }) }),
  geometry({ id: 'tri', stroke: '#fff', labelFill: '#fff', build: tween(0, 6, { duration: 3 }),
    values: tween({ cx: 200 }, { cx: 400 }, { start: 3, duration: 2 }), elements: [
      { id: 'A', kind: 'point', at: [100, 650], label: 'A' }, { id: 'B', kind: 'point', at: [500, 650], label: 'B' },
      { id: 'C', kind: 'point', at: ['cx', 420], label: 'C' }, { id: 'AB', kind: 'segment', from: 'A', to: 'B', label: 'b' },
      { id: 'H', kind: 'foot', from: 'C', to: 'AB', label: 'H' }, { id: 'CH', kind: 'segment', from: 'C', to: 'H', dash: [8, 6] },
    ] }),
  axes({ ...P, stroke: '#fff', labelFill: '#fff' }),
  plotFunction({ ...P, fn: 'x^3/4 - x', stroke: '#22d3ee', draw: tween(0, 1, { duration: 2 }), tangent: tween(-2, 2, { start: 2, duration: 4 }) }),
] });
```
Local coordinates: a `tex` node is centered on its origin (like text); a `geometry` node's coordinates are its local pixels (at x = y = 0, canvas pixels); a plot's box of `width` x `height` is centered on its origin. To fade a geometry or plot as one layer, fade a group around it (a node's own opacity applies to each of its ops).

## The `tex` node
| prop | default | meaning |
|---|---|---|
| `tex` | '' | TeX source. Keyframes and tweens between two expressions morph term by term |
| `display` | true | display style; false for inline (text) style |
| `size` | 48 | pixels per em |
| `anchorX`, `anchorY` | 0.5 | the point of the expression's box on the origin |
| `fill` | #000000 | glyph paint; stroke props as on `path` (stroke, strokeWidth, dash, trims) |
| `colors` | {} | term colors: `{ "lhs": "#f97316" }` |
| `unmatched` | fade | in a morph, glyphs with no partner `fade` out and in, or `scale` about their center |
| `matches` | {} | morph renames: `{ "p": "q" }` pairs term p of the earlier expression with term q |

- Terms: `{{name: tex}}` is short for `\cssId{name}{tex}`; they nest, and `{{a}}` (no colon) stays a plain group. `\color{red}` works too.
- MathJax 4 (`@mathjax/src`, Apache-2.0) with the TeX packages base, ams, html, color, boldsymbol and braket, and the SVG output with the New Computer Modern font. `\newcommand` and `\def` are not loaded, so no expression changes how another renders. Conversion is synchronous and pure: MathJax is set up once at import, and every font range Omni bundles is imported statically (fonts.ts: symbols, arrows, shapes, accents, calligraphic, script, fraktur, double-struck, sans-serif, monospace, accented Latin; about 1.8 MB of source). Characters of other ranges (Hebrew, Cyrillic, extended Greek, ...) give `OMNI_MATH_UNSUPPORTED`.
- Output: MathJax's `<path>` and `<rect>` elements, transforms and nested viewports (clipped) become cubic contours, cached per thread by TeX source (`layoutTex(tex, display)`: glyphs with key, outline, bounds, term ids, color). Checked against MathJax's own SVG for 20 expressions (`src/tex/mathjax.test.ts`): every outline point within 0.01 px (measured 2.3e-13 px at 64 px per em), pixels within antialiasing.
- A still expression draws one path per color; render caches the parsed CanvasKit path by its data, so a still expression parses once.

## Term morphs (`morphTex`)
`tex: keyframes([[0, A], [1, B]])` morphs; `texSteps([A, B, C], { start, hold, morph, easing })` makes the keyframes of a derivation. While a segment runs, the evaluated `tex` value is an encoded morph state (`decodeMorph` reads it); at the ends it is exactly the source, and the frames equal the still expression byte for byte. The idea is Manim's TransformMatchingTex:
1. Terms match by id: a glyph belongs to the innermost term around it whose id (after `matches`) is in both expressions. A term with the same glyphs on both sides moves glyph by glyph; one that changes (a becoming two a's, `(a+b)^2` becoming `a^2+2ab+b^2`) morphs as one shape with `@omni/vector`'s morph.
2. The other glyphs pair by the longest common subsequence of their characters, in reading order. A pair with the same outline moves (its points blend: a slide and scale); one whose outline differs (a delimiter that grew, a rule that stretched) morphs.
3. The rest fades or scales (`unmatched`). Order matters for LCS: in `x + 1` to `1 + x` one of the two free glyphs fades; give terms ids to move them.

`morphTex(from, to, { display, unmatched, matches, colors, size, anchorX, anchorY })(progress)` returns the pieces (`{ d, from, to, mix, opacity }`); `.plan` lists `pairs` (`by` id or lcs, `mode` move or morph), `leaving` and `arriving` glyphs, so agents can check a morph as text.

## Geometry: the `geometry` node
`elements` is the construction, in order; each element is built from earlier ones. `values` holds named numbers; any number in an element may be an expression over them (`"at": ["cx", "300 + 20 * t"]`). Both props blend structurally when animated (numbers blend, same-shaped arrays and objects blend item by item), so a tween of `values` moves free points and everything built on them follows.

| kind | fields |
|---|---|
| point | `at: [x, y]` (numbers or expressions), or `on: id, t` (a point along a segment, line, circle, arc or polygon, t from 0 to 1) |
| midpoint | `of: [P, Q]` or `of: segment` |
| intersection | `of: [a, b]` of lines, segments, rays, circles, arcs; `which` (0, 1) picks one of two, in order along the first line or around the first circle |
| foot | `from: P, to: line`: the foot of the perpendicular |
| line, segment, ray | `through: [P, Q]`; `from, to`; `from, through` |
| perpendicular, parallel | `through: P, to: line` (infinite lines, cut to `extent`) |
| tangent | `to: circle, through: P`, `which`; P on the circle gives the tangent at P |
| circle | `center`, and `through: P` or `radius` |
| arc | `center`, `from: P, to: Q` (short way, radius \|OP\| unless `radius`), or `radius, start, end` (degrees, clockwise on screen) |
| polygon | `points: [P, Q, R, ...]` |
| angle | `at: B, from: A, to: C`: the arc the short way, `radius`; `right: 'auto'` (default) draws a square mark at 90 degrees; `marks` (1 to 3 ticks) |
| label | `at: P` or `[x, y]`: text only |

Every element takes `label` (TeX), `hidden` (a helper that is not drawn), `step`, `draw` (0 to 1), `stroke`, `fill` (null for none), `width`, `dash`, `radius` (points, angles), `labelColor`, `labelSize`, `opacity`; segments take `marks` (equal-length ticks). Node props: `build` (element k draws while build goes from k to k + 1, in list order unless `step` says otherwise; null draws all), `extent` ([x0, y0, x1, y1], default the 1920x1080 canvas), `stroke`, `strokeWidth` (3), `fill` (polygons and wedges, null), `pointRadius` (6), `pointFill`, `angleRadius` (36), `labelSize` (32), `labelFill`, `labelGap` (8).
- A construction with no answer at some moment (parallel lines meeting, a tangent from inside a circle) is not an error: that element and its dependents are not drawn. Structural mistakes (unknown kind, a reference to a later element, a segment as a center) throw `OMNI_MATH_BAD_CONSTRUCTION`.
- Labels: each label has candidate positions around what it names (16 directions at three distances for a point, both sides of a segment's middle and nearby, outside a circle, inside an angle's bisector), in order of preference, starting away from the figure's center. It takes the candidate whose box overlaps the least ink: strokes (length inside the box times width), points, earlier labels and the area outside `extent`. Labels are placed in element order, so positions are deterministic and do not jump during `build`. On a dense test construction (a decagon with 32 labels) no label touches another label, a point or a line.
- `geometryState(props)` returns the evaluated elements, marks, label boxes with scores and candidates, and obstacles, for checks.

## Plots
Plot nodes share a frame: `xRange`, `yRange` ([min, max]), `width`, `height` (the box, centered on the origin, y up). Give axes, grids and curves the same frame and position and they line up.

| type | builder | own props (defaults) |
|---|---|---|
| plot.axes | `axes` | `xStep`, `yStep` (0: a round step), `ticks`, `tickSize` (10), `labels` (TeX numbers), `labelSize` (24), `labelFill`, `arrows`, `xLabel`, `yLabel`, `stroke`, `strokeWidth` (2), `draw` |
| plot.grid | `grid` | `xStep`, `yStep`, `subdivisions` (minor lines at half opacity), `stroke`, `strokeWidth` (1), `draw` |
| plot.numberline | `numberLine` | `range`, `step` (1), `length` (800), `ticks`, `labels`, `marks` (values with dots), `markRadius`, `markFill`, `arrows`, `draw` |
| plot.function | `plotFunction` | `fn` (y in x), `values`, `domain`, `samples` (64), `tolerance` (0.25 px), `tangent` (x or null), `tangentLength` (260), `tangentStroke`, `tangentWidth`, `tangentDot`, curve style |
| plot.parametric | `parametric` | `xt`, `yt` (in t), `range` ([0, 2pi]), `values`, `samples`, `tolerance`, curve style |
| plot.implicit | `implicitCurve` | `fn` (F(x, y); the curve is F = 0), `values`, `resolution` (120 cells across), curve style |
| plot.field | `vectorField` | `fx`, `fy`, `values`, `spacing` (60 px), `length` (48 px, the longest arrow), `normalize`, `stroke`, `strokeWidth`, `draw` (arrows grow) |

Curve style: `stroke`, `strokeWidth` (4), `dash`, `draw` (draw-on: the stroke trim of the whole curve, 0 to 1). The tangent fades in with `draw` and is cut to the box.
- Expressions: numbers, `+ - * / % ^` (`-2^2` is -4), `2x` and `3(x+1)`, pi, e, tau, the variables x, y, t and the keys of `values`, and sin cos tan asin acos atan atan2 sinh cosh tanh sec csc cot exp ln log (natural) log10 log2 sqrt cbrt abs sign floor ceil round frac min max pow hypot mod clamp lerp step smoothstep. Compiled once to closures; no eval. Errors give the position (`OMNI_MATH_BAD_EXPR`).
- Sampling: equal steps, each halved while its midpoint strays from the chord by more than `tolerance` or the chord is longer than 32 px, to 12 levels. A step still not flat at the deepest level, or with an undefined end, is bisected toward the larger jump: a continuous curve joins up; a pole, a jump or an edge of the domain is a break, found to about 1e-15 relative. Pieces are cut to the box. tan(x) on [-2pi, 2pi] gives 5 pieces with breaks within 1e-9 of the poles, 1/x two pieces, atan(1000x) one; no chord crosses an asymptote. `sampleFunctionPlot(props)` returns pieces and breaks.
- Implicit curves: marching squares with linear crossings and saddles settled by the cell center, chained into polylines (closed loops stay closed), in a fixed order.

## JSON scenes
The types and their props appear in `sceneSchema()` through the registry. Prop names and values are the same as in TS: `{ "type": "tex", "tex": { "kind": "keyframes", "frames": [[0, "{{l: a}} + b"], [1, "b + {{l: a}}", "cubic-in-out"]] } }`, `{ "type": "geometry", "values": { "kind": "tween", "from": { "cx": 100 }, "to": { "cx": 300 }, "duration": 2 }, "elements": [...] }`, `{ "type": "plot.function", "fn": "sin(x)" }`. `examples/test/spine-math.test.ts` round-trips the reference scene through `printScene` and `compileScene` to the same IR and frames.

## Determinism, costs, parity
- P1 at 200 runs for all nine types, cold, warm and with a starved layer cache, under the purity guard (most TeX in it is converted for the first time inside the guard): `src/math.prop.test.ts`.
- `spine/math` (12 s at 720p30) renders at 17 to 21 ms per frame on one worker (p50 13 to 16 ms, p95 21 to 26 ms). Setting up MathJax with the bundled font ranges takes about 260 ms per thread, at import; a conversion then takes 2.7 ms median and 6.6 ms p95 over the 20 test expressions. In a browser bundle the package adds about 1.8 MB (unminified: MathJax, the font ranges and the math code).
- Browser parity (SwiftShader, Chromium 156, every 60th frame and the 8 goldens): raster identical on 12 of 12 frames; WebGL SSIM min 0.99880, mean 0.99914.
