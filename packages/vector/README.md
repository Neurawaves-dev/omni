# @omni/vector

Vector graphics and effects: path booleans, morphs between arbitrary paths, SVG import, Lottie through Skottie, SkSL effects (grain, vignette, blur, glow, LUT grading, chroma key and your own), adjustment layers, track mattes, transitions between two subtrees, and the inline raw `draw` node. Importing the package registers its node types in `@omni/core`, its drawers in `@omni/render`, the morph as the interpolator of `path.d` keyframes, and itself as a render worker module, so parallel renders of in-memory compositions work.

```ts
import { composition, group, keyframes, path, rect } from '@omni/core';
import { adjust, draw, glow, lottie, lottieAsset, lutAsset, mask, svg, transition } from '@omni/vector';

// HEX and STAR are path data; svgText, lottieJson and cubeText are file contents.
const logo = path({ id: 'logo', d: keyframes([[0, HEX], [1.2, STAR, 'cubic-in-out']]), fill: '#fde047' }); // morphs
const scene = composition({
  id: 'demo', width: 1280, height: 720, fps: 30, duration: 6,
  assets: { clip: lottieAsset(lottieJson), grade: lutAsset(cubeText) },     // data: URIs, self-contained
  children: [
    transition(glow({ radius: 20, children: [logo] }), group({ children: [
      mask(svg(svgText, { width: 380 }), rect({ width: 440, height: 520, y: keyframes([[2, 460], [3.6, 60]]) }), { feather: 14 }),
      lottie({ asset: 'clip', x: 900, y: 360, width: 320 }),
    ] }), { kind: 'wipe', progress: keyframes([[1.4, 0], [2.2, 1]]) }),
    draw({ id: 'plasma', bounds: { width: 400, height: 300 }, deps: ({ t }) => ({ t }),
      paint: (canvas, ctx) => { /* raw CanvasKit; ctx.shader(sksl, uniforms) for runtime effects */ } }),
    adjust('lut', { lut: 'grade', region: { shape: 'rect', x: 0, y: 0, width: 640, height: 720 } }),
    adjust('vignette', { amount: 0.55 }),
    adjust('grain', { amount: 0.05, phase: ({ frame }) => frame }),
  ],
});
```

Main exports:
- Nodes: `fx(name, …)` and `adjust(name, …)` for any registered effect, with `grain`, `vignette`, `blur`, `glow`, `lutGrade`, `chromaKey` shortcuts; `mask(content, matte, …)`; `transition(from, to, …)` (crossfade, wipe, push, zoom, shape reveal); `lottie`; `draw`; `pathBool`; `svg(text, options)`.
- Paths: `morph(from, to, options)` and `morphPaths`, `pathOp(op, a, b)`, `PATH_OPS`; path data as cubic contours: `parsePath`, `formatContours`, `transformContours`, `contourBounds`, `flattenContour`, `cubicAt` (used by `@omni/math`).
- SVG: `importSvg(text, options)` gives `{ node, width, height, warnings }`.
- Assets: `lottieAsset`, `lottieInfo`, `lottiePlayback`, `lutAsset`, `parseCube`, `writeCube`, `dataAsset`, `provideAsset`.
- Effects: `registerEffect` (SkSL or native), `effectNames`, `effectDef`, `registerEffectNodes`, `registerVector(registry)` for a registry other than the default one.
- Errors: `VECTOR_ERRORS`, `vectorError`.

`@omni/vector/node` adds `loadVectorAssets(ir, { baseDir })`, which reads Lottie and LUT assets whose `src` is a file path. Importing it also registers an asset loader that does this for every Node renderer (relative to the render's `assets.baseDir`) and adds it to the worker modules, so each render worker reads the files too. Everything else is browser-safe; Biome enforces it.

Reference scene: [`examples/spine/vector.ts`](../../examples/spine/vector.ts), its assets made by `spine/make-vector.ts`.

Themes: `path.bool` mirrors `path`, so under a theme it takes the theme's stroke width, caps, joins and dashes ([docs/agents/themes.md](../../docs/agents/themes.md)).

Docs: [docs/agents/vector.md](../../docs/agents/vector.md) and [docs/agents/errors.md](../../docs/agents/errors.md#vector-omnivector).
