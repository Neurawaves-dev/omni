# @omni/vector: paths, morphs, SVG, Lottie, effects, masks, transitions, the draw node

`import '@omni/vector'` (or any named import) registers every node type below in core's default registry, their drawers in render's, and the morph as the interpolator of `path.d`. Errors: [errors.md](errors.md#vector-omnivector). Reference scene: `examples/spine/vector.ts`.

## Paths
- `path.d` keyframes and tweens between two paths morph: `path({ d: keyframes([[0, A], [1, B, 'cubic-in-out']]) })`. Without `@omni/vector` loaded a path switches at the end of the segment.
- `morph(a, b, { segments?, decimals? })(progress)` gives path data; `morphPaths(a, b, u)` is one call. Progress 0 and 1 (and anything outside) return `a` and `b` themselves, so endpoint frames draw the source paths byte for byte (tested at frame level).
- How: both paths become cubic contours; contours pair greedily by center and size; a surplus contour shrinks into (or grows out of) a point at its nearest partner; each pair is split at half arc length of its longest segment until both have the same count (default at least 8); the second contour is rotated and, when closer, reversed to minimize the squared distance between points. Idea from Manim and flubber, code our own.
- Use `fillRule: 'evenodd'` for shapes with holes: the in-between contours keep their direction only approximately.
- `pathBool({ a, b, op, fill, stroke… })`: union, intersect, difference (a minus b), xor, reverse-difference, through CanvasKit `Path.op` while the frame is evaluated (CanvasKit must be loaded; renderers do it). Both operands are path data, so they morph too. XOR is (a - b) union (b - a), because Skia's XOR is even-odd. `pathOp(op, a, b)` returns the data.

## SVG
`svg(text, { id?, width?, height?, origin? })` or `importSvg(text)` (`{ node, width, height, warnings }`). Imported: `svg` (viewBox), `g`, `defs`, `use`, `path`, `rect` (rounded), `circle`, `ellipse`, `line`, `polyline`, `polygon`, linear and radial gradients (href chains, both unit systems, gradient transforms that keep shapes similar), transform lists, presentation attributes, `style` attributes and simple `<style>` rules (tag, `.class`, `#id`). Reported in `warnings`, not imported: text, images, filters, masks, clip paths, patterns, markers, non-uniform gradient transforms. The picture is centered on the node's origin (`origin: 'top-left'` to change), fitted inside `width` x `height`.

## Lottie
- `lottieAsset(json)` makes a `data:` asset; `lottie({ asset, frame, width?, height? })` draws it centered on the origin, fitted inside the box, seeked to `frame` (clamped to the animation; fractions blend).
- `frame: lottiePlayback(lottieInfo(json), { speed?, offset?, loop? })` follows the node's local time.
- Skottie (canvaskit-wasm full build) draws shapes, gradients, masks, mattes and trim paths; it has no fonts or images here.
- Skottie reads the clock while it parses an animation (for its load statistics). Animations are therefore parsed when a renderer is made (the drawer's `prepare` hook in `@omni/render`), never in frame code. File-backed assets: importing `@omni/vector/node` makes every Node renderer read them (relative to the render's `assets.baseDir`), in each render worker too; `await loadVectorAssets(ir, { baseDir })` does it by hand (to evaluate without rendering), and `provideAsset(src, bytes)` gives bytes to this thread only.

## Effects
`fx(name, { …uniforms, clip?, children })` applies an effect to its children as one layer. `adjust(name, { …uniforms, region? })` is an adjustment layer: it applies to everything drawn before it in the same parent (earlier siblings and the parent's own drawing), inside `region` (a clip shape in its local pixels; null for everywhere), mixed in by its `opacity`. It draws no children. As a direct child of a mask or transition it has nothing below it.

| effect | props (defaults) | notes |
|---|---|---|
| grain | amount 0.08, size 1.5, phase 0, mono true | covers the frame; whole `phase` values give new grain (`grain()` defaults it to the frame number); cells are whole device pixels |
| vignette | amount 0.6, radius 0.5, softness 0.55, roundness 0, center [0.5, 0.5], color #000 | covers the frame; a radial gradient with smoothstep stops |
| blur | radius 8 | Gaussian, standard deviation in composition pixels; the box grows by 3 sigma |
| glow | radius 16, intensity 0.8, threshold 0.5 | bright pass, blur, added to the content in its own layer |
| lut | lut (asset id), intensity 1 | `.cube` 3D LUT (`lutAsset(text)`, `parseCube`, `writeCube`), trilinear in the shader |
| chroma-key | key #00ff00, similarity 0.18, smoothness 0.08, spill 0.6 | distance in CbCr; spill pulls fringes toward gray |

Effects with frame coverage (grain, vignette) fill the frame whatever their content covers, so as `fx` wrappers they need children; put them last in the root as `adjust('grain')` and `adjust('vignette')`.

Your own: `registerEffect({ name, doc?, uniforms, sksl, assets?, sampling?, coverage? })`. The SkSL declares `uniform shader src;` (the content, premultiplied) and one uniform per entry of `uniforms` (`float`, `float2` for vec2, `half4` for color, `float` 0 or 1 for bool); the renderer fills `float4 u_frame` (the frame as left, top, width, height in the shader's pixels), `float u_scale`, `float2 u_size` and, for a `lut` asset, `float u_lut_size`. Each effect gives `fx.<name>` and `adjust.<name>` with one animatable prop per uniform. A native effect gives `pad(values, scale)` and `draw(env, image, box, values, scale, frame)` instead of `sksl`.

## Masks and transitions
- `mask(content, matte, { mode: 'alpha' | 'luma', invert, feather })`: the content shows where the matte is opaque (or bright); the matte is not drawn. `feather` blurs the matte (sigma in composition pixels). Animate the matte for reveals.
- `transition(from, to, { kind, progress, … })`: `progress` 0 shows only `from`, 1 only `to` (both exact). Kinds: `crossfade`; `wipe` (`angle` in degrees, 0 = left to right, `softness` as a fraction of the frame); `push` (whole-pixel shifts along `angle`); `zoom` (`amount`, 0.25 = 25%); `shape` (`shape`: circle, square, diamond, star or `path` with `shapePath`, growing from `origin` in frame fractions until it covers the frame). Animate `progress` with any easing; nest transitions to chain scenes, and give each scene a `window` so hidden scenes cost nothing.

## The draw node
```ts
draw({ id: 'plasma', bounds: { width: 400, height: 300 }, deps: ({ t }) => ({ t }), paint: (canvas, ctx) => {
  const shader = ctx.shader(SKSL, { time: (ctx.deps as { t: number }).t, size: [400, 300] });
  const paint = new ctx.ck.Paint(); paint.setShader(shader);
  canvas.drawRect(ctx.ck.XYWHRect(ctx.bounds.x, ctx.bounds.y, 400, 300), paint);
  paint.delete(); shader.delete();
} });
```
- `paint(canvas, ctx)` draws in the node's local space, clipped to `bounds` (centered on the origin unless `x`, `y` are given). `ctx`: `ck`, `bounds`, `deps`, `scale` (device pixels per unit), `shader(sksl, uniforms?, children?)` (compiled once per program).
- It must be a pure function of the canvas and `ctx.deps`: it runs under the purity guard (clock, `Math.random`, timers throw `OMNI_CORE_IMPURE`). Time reaches it only through `deps`. Do not create Skottie animations in it.
- The result is an image of the node's device box, cached by paint, bounds, deps, the device transform's linear part and its offset within the box (48 MB per backend). Every frame draws through the image, so bytes never depend on the cache.
- Functions do not travel in the IR: build the composition with `draw()` in the module that renders it (workers load the module, so `--workers n` works). A parsed IR in another process fails with `OMNI_VECTOR_DRAW_UNBOUND`. Ids must be unique in a process. The node takes the common props (transform, opacity, blend, visibility, window) and no children; put it in a group to clip it.

## How scope effects work (core and render)
- A node type may define `scope(ctx) => { kind, data, mode }`. Evaluate wraps its ops in a `begin` op carrying `fx: { kind, data, split }`. Modes: `wrap` (its content is one input: `fx.*`), `split` (each direct child is its own input, in order, hidden ones empty: masks, transitions, draw), `below` (the parent's earlier content is the input; evaluate splices the begin op before it: `adjust.*`). Plain scenes never get an `fx` field, so their bytes are unchanged.
- Render: `registerScopeDrawer({ kind, extent?, draw, prepare? })`. The executor opens the scope like any begin (save, clip, opacity and blend layer), draws each input into an image over the effect's device box (`extent` grows it for blurs, or makes it the frame), and calls `draw`. Fx scopes count as isolated layers; the layer cache never picks a range inside one.
- `prepare(env, ir)` on any custom or scope drawer runs once when a renderer is made, outside frame code.

## Costs (CPU raster, WASM, dev machine, 1280x720)
SkSL runs slowly on CanvasKit's CPU raster backend: 40 ns per pixel for a constant color, 88 ns for reading `src`, about 170 ns for a little math. Measured whole-frame costs on a plain frame (2 ms alone): grain 350 ms, vignette 55 ms, LUT 950 ms. `spine/vector` renders at 941 ms per frame on one worker (p50 687 ms, p95 1732 ms); WebGL draws it in about 165 ms on SwiftShader. Use `region` and `clip` to bound effects, `window` to drop hidden scenes, and `--workers n`.

## Reference scene and parity
`examples/spine/vector.ts` (10 s at 720p30): a hexagon-with-hole logo morphs to a star and back under a glow; a wipe to the imported SVG logo rising through a feathered mask beside the Lottie clip; a star shape reveal to a draw node painting a plasma shader, graded by a sweeping regional LUT adjustment; vignette and moving grain over everything. Assets come from `spine/make-vector.ts` (`pnpm -F @omni/examples make:vector`; the test checks the committed files). Goldens: frames 0, 30, 60, 114, 135, 213, 255, 299. Browser parity (SwiftShader, Chromium 156): raster identical on 11 of 11 sampled frames; WebGL SSIM min 0.99961, mean 0.99983.
