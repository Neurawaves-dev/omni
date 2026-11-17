# @omni/math

The math pack: TeX drawn as glyph outlines through MathJax 4 (Apache-2.0), with term-by-term morphs between expressions; geometry as a construction graph whose dependents follow animated points, with labels kept clear of other marks; and plots (axes, grids, number lines, function and parametric curves with adaptive sampling and breaks at discontinuities, implicit curves by marching squares, vector fields), all with draw-on animation. Importing the package registers its nine node types in `@omni/core` and itself as a render worker module. Every node emits plain path and ellipse ops, so browsers draw them exactly as Node does. Browser-safe.

```ts
import { composition, tween } from '@omni/core';
import { axes, geometry, implicitCurve, plotFunction, tex, texSteps } from '@omni/math';

const frame = { x: 960, y: 360, width: 640, height: 400, xRange: [-3, 3], yRange: [-2, 2] };
export default composition({ id: 'demo', width: 1280, height: 720, fps: 30, duration: 6, children: [
  tex({ x: 320, y: 120, size: 44, fill: '#fff', colors: { a: '#f97316' },
    tex: texSteps(['{{a: a}}x = b', 'x = \\frac{b}{{{a: a}}}'], { start: 1 }) }),          // terms morph by id
  geometry({ stroke: '#fff', labelFill: '#fff', build: tween(0, 5, { duration: 2 }),
    values: tween({ cx: 200 }, { cx: 400 }, { start: 2, duration: 2 }), elements: [
      { id: 'A', kind: 'point', at: [100, 600], label: 'A' }, { id: 'B', kind: 'point', at: [500, 600], label: 'B' },
      { id: 'C', kind: 'point', at: ['cx', 400], label: 'C' }, { id: 'AB', kind: 'segment', from: 'A', to: 'B' },
      { id: 'H', kind: 'foot', from: 'C', to: 'AB', label: 'H' },                                // follows C
    ] }),
  axes({ ...frame, stroke: '#fff', labelFill: '#fff' }),
  plotFunction({ ...frame, fn: 'tan(x)', stroke: '#22d3ee', draw: tween(0, 1, { duration: 2 }) }),   // no line across the poles
  implicitCurve({ ...frame, fn: 'x^2 + y^2 - a', values: tween({ a: 1 }, { a: 3 }), stroke: '#a3e635' }),
] });
```

Main exports:
- Nodes: `tex`, `geometry`, `axes`, `grid`, `numberLine`, `plotFunction`, `parametric`, `implicitCurve`, `vectorField`; `texSteps` for derivations.
- TeX: `layoutTex` (glyphs with term ids), `morphTex` and `planTexMorph` (the matching, as data), `mathJaxSvg` (MathJax's own markup), `expandTerms` (the `{{id: ...}}` shorthand), `decodeMorph`, `BUNDLED_FONT_RANGES`, `TEX_PACKAGES`.
- Geometry: `construct`, `geometryState` (elements, marks, placed labels), `placeLabels`, `overlapScore`, `ELEMENT_KINDS`.
- Plots: `sampleCurve`, `sampleFunctionPlot` (pieces and breaks), `marchingSquares`, `niceStep`, `ticks`.
- Expressions: `compileExpr`, `evalExpr`, `EXPR_FUNCTIONS`. Structural blending: `lerpJson`.
- Errors: `MATH_ERRORS`, `mathError`; `registerMath(registry)` for a registry other than the default one.

Reference scene: [`examples/spine/math.ts`](../../examples/spine/math.ts).

Themes: under a theme `tex`, the plot nodes and `geometry` take their ink, accent, grid and muted colors and their stroke widths from the theme ([docs/agents/themes.md](../../docs/agents/themes.md)).

Docs: [docs/agents/math.md](../../docs/agents/math.md) and [docs/agents/errors.md](../../docs/agents/errors.md#math-omnimath).
