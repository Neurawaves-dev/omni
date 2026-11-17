# @omni/render

Paints FrameStates with CanvasKit and turns them into files. It loads CanvasKit in Node (the "full" canvaskit-wasm build, with Paragraph and Skottie for later packages), draws the flat draw list from `evaluate()`, hashes frames, draws settled subtrees from cached layer images, encodes with ffmpeg as an external process, and splits long renders across worker threads.

```ts
import { createFrameRenderer, render, moduleSource } from '@omni/render';

// One frame at a time: unpremultiplied RGBA bytes, a SHA-256, stats.
const renderer = await createFrameRenderer(ir, { background: '#000', assets: { baseDir: 'scenes' } });
const rgba = renderer.render(42);
const hash = renderer.hash(42);
renderer.dispose();

// Whole files: codec from the extension, hardware with fallback, chunked workers.
const result = await render(ir, { output: 'out/intro.mp4' });
await render(moduleSource('scenes/intro.ts'), { output: 'out/intro.mp4', codec: 'h264-nvenc', workers: 2 });
await render(ir, { output: 'out/intro.webm', audio: { path: 'voice.wav' } });   // VP9 with alpha
result.msPerFrame; result.framesPerSecond; result.peakRssBytes; result.encoder.fallback;
```

Main exports:
- Rendering: `render`, `createFrameRenderer` / `FrameRenderer` (on the shared `FrameRendererCore`: `render(frame)`, `drawFrame`, `drawTime(t)`, `frameAt(t)`, `readPixels`), `outputGeometry`, `renderLoop`.
- Backends: `createNodeBackend` / `NodeRasterBackend` (the shared `RasterBackend`; the `Backend` and `CanvasKitBackend` interfaces: `createSurface`, `draw`, `readPixels`, `dispose`), `loadCanvasKit`, `loadedCanvasKit`, `canvasKitInfo`.
- Drawing: `execute`, `OP_HANDLERS`, `DRAWN_OP_TYPES`, `registerCustomDrawer` / `CustomDrawerRegistry` for `custom` op kinds, `registerScopeDrawer` for `fx` scopes (masks, transitions, effects), and `prepare` hooks that load resources when a renderer is made.
- Caching: `LayerCache`, `planLayers`, `selectLayers`, `LAYER_COSTS`.
- Encoding: `openEncoder` / `PipeEncoder`, `chooseEncoder`, `trialEncode`, `findFfmpeg`, `CODECS`, `joinChunks`, `paletteGif`.
- Formats and ranges: `PRESETS`, `getPreset`, `splitRange`, `parseFrameRange`.
- Worker modules: `registerWorkerModule(import.meta.url)` (every render worker imports the module before drawing; packages that register node types or drawers call it from their entry), `workerModules`, `registerAssetLoader` (Node asset loading in every renderer, workers included), and `workerExpectations` / `checkWorker`, which raise `OMNI_RENDER_WORKER_MODULE` when a worker lacks a node type.
- `frameHash` (SHA-256 of RGBA), `frameDigest` (the same through SubtleCrypto, async), `unpremultiply`, `RENDER_ERRORS`.

Browsers: `@omni/render/browser` (also the `browser` export condition of `@omni/render`) has the drawing, caching and preset exports plus `loadCanvasKit({ wasmUrl })`, `createBrowserRenderer(ir, { backend: 'webgl' | 'raster', canvas })` / `BrowserRenderer` (`showFrame`, `showTime`, `present`, async `hash`), `WebGLBackend`, `BrowserRasterBackend` (byte-identical to Node), `fetchImageAssets`, and `exportVideo` (MP4 through WebCodecs and Mediabunny). Its sources are typechecked without Node types (`tsconfig.browser.json`).

`src/draw`, `src/cache`, `src/browser`, `frame-core.ts` and `raster-backend.ts` never import Node modules (Biome enforces it).

Scripts: `node packages/render/scripts/verify-chunks.ts <module.ts> [workers] [a-b]` renders losslessly with 1 and N workers and checks every decoded frame against the renderer's hashes.

Render workers also check, before loading a composition, that they have the theme resolver when it has a theme (`@omni/themes` registers itself as a worker module).

Docs: [docs/agents/render.md](../../docs/agents/render.md) and [docs/agents/errors.md](../../docs/agents/errors.md#render-omnirender).
