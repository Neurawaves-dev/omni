# @omni/render and `omni render`

Draws FrameStates with CanvasKit, hashes frames, caches layers, encodes with ffmpeg and renders in parallel. Errors: [errors.md](errors.md#render-omnirender). Core concepts (FrameState, ops, paints): [core.md](core.md).

## Quick start
```sh
pnpm omni render examples/spine/shapes.ts -o out/shapes.mp4            # libx264
pnpm omni render scene.ts -o out/a.mp4 --codec h264-nvenc --workers 2  # NVENC, falls back to libx264
pnpm omni render scene.ts -o out/a.webm --frames 0-89 --audio voice.wav
```
```ts
import { render, createFrameRenderer, moduleSource } from '@omni/render';
const result = await render(ir, { output: 'out/a.mp4' });  // or render(moduleSource('scene.ts'), ...)
const r = await createFrameRenderer(ir);                   // r.render(frame): RGBA bytes; r.hash(frame)
```
A module for the CLI default-exports a composition, or a function `(params) => composition`; `--preset` passes `{ preset, aspect, width, height, fps }`.

## CanvasKit and backends
- `loadCanvasKit()` loads `canvaskit-wasm/full` (0.42.0, BSD-3-Clause) once per thread: 8,242,911 bytes of WASM, 38 ms to load on the dev machine (about 55 ms each when two workers load at once). The full build has Paragraph (HarfBuzz, ICU) for T3 and Skottie for T9; the default build lacks Skottie. `canvasKitInfo()` reports version, size, load time and features. `loadedCanvasKit()` returns the instance synchronously once it has loaded (text shapes with it during evaluation).
- Backend interface (design 5): `createSurface(w, h)`, `draw(frame, surface, options)`, `readPixels(surface) -> RGBA`, `dispose()`. `NodeRasterBackend` (the shared `RasterBackend`) draws into premultiplied RGBA memory it owns. CanvasKit's own `MakeSurface` is unpremultiplied, which made a translucent fill 13 times slower and an image blit 30 times slower in T2's measurements, so it is not used. Browsers: see [Browser](#browser).
- `readPixels` returns unpremultiplied sRGB RGBA, rows top to bottom. Opaque frames (an opaque background) are copied as they are; frames with transparency are unpremultiplied in JS: `round(c * 255 / a)`.
- `src/draw`, `src/cache`, `src/browser` and the shared frame loop (`frame-core.ts`, `raster-backend.ts`) import no Node modules; the browser backends reuse them.

## Drawing rules
- Every op applies `base · matrix` itself (`base` scales the composition to the output size); the canvas matrix is the identity between ops. Clips are transformed to device space and applied with antialiasing.
- `begin`: save, clip, then `saveLayer` with opacity and blend mode when either is not the identity, bounded by the content's device box. `end`: restore.
- A leaf with both fill and stroke and opacity < 1 or a blend mode draws both into one layer; with one paint, the paint carries opacity and blend.
- Gradients interpolate in premultiplied sRGB (CSS behavior). Conic `angle` is degrees, 0 pointing up, clockwise (CSS `conic-gradient(from <angle>)`). Spread: pad, repeat, mirror.
- Strokes: trim first (fractions of the total length over all contours; `trimOffset` shifts and wraps the visible part), then dashes along what is left. Rect strokes that need a path start at the top-left corner and run clockwise; ellipse strokes start at 12 o'clock and run clockwise.
- Images: decoded once per asset, stored premultiplied (or typed opaque when every pixel is) with mipmaps. `linear` is bilinear on the nearest mipmap level, `nearest` is nearest, `cubic` is Mitchell (B = C = 1/3). An asset's declared `width`/`height` and `sha256` must match the file. Sources: relative paths (against `assets.baseDir`), absolute paths, `file:` URLs, `data:` URIs; never URLs.
- Leaves wholly outside the canvas are skipped (boxes are conservative, so this never changes pixels).
- `custom` ops go to the drawer registered for their `kind` (`registerCustomDrawer({ kind, draw, bounds?, composite?, prepare? })`). Drawers must be pure. A missing drawer throws `OMNI_RENDER_NO_DRAWER`. `OP_HANDLERS` is typed over every FrameState op type, and a test fails when core adds an op type with no drawer.
- `begin` ops with an `fx` go to the scope drawer for `fx.kind` (`registerScopeDrawer({ kind, draw, extent?, prepare? })`): the scope opens as usual, each input range is drawn into an image over the effect's box, and the drawer composites them ([vector.md](vector.md#how-scope-effects-work-core-and-render)). Nothing inside an fx scope is a layer-cache candidate.
- `prepare(env, ir)`, on any custom or scope drawer, runs once when a renderer is made, outside frame code, to load what the composition needs (Skottie animations, for example).

## Frame hashes
`frameHash(rgba)` is SHA-256 of the unpremultiplied RGBA bytes, as hex. Same IR, options, package versions, backend and JS engine give the same hash (P1, tested at 200+ cases with cold, warm and starved caches, under the purity guard). Golden hashes live in `<package>/test/golden/` with the Node, V8 and CanvasKit versions they were recorded with.

## Layer cache
- Candidates are nodes with children; a candidate's content is its descendants' ops, one contiguous range.
- At frame f a candidate draws from a cached image when its ops at f + 1 are identical to its ops at f (settled), no blend mode in it reaches the backdrop (isolated), and the cost model says drawing costs more than 1.25 times blitting the image (`LAYER_COSTS`, measured in T2: gradients 26 ns per pixel, resampled images 55 ns, opaque solid fills 0.27 ns, a translucent blit 3.2 ns, about 5 us per op). Outer candidates win over nested ones.
- Every condition is a pure function of the IR and f, so seeking, chunking and cache budgets never change bytes. Turning the cache off (`layerCache: false`, `--no-cache`) can change edge pixels by a level or two, because cached content is composited as one layer.
- Keys are BLAKE3 hashes of the ops' JSON, the device transform and the canvas size. Images are fully opaque layers typed opaque, which draw as plain copies.
- `LayerCache` is an in-memory LRU bounded by bytes (default 128 MB per renderer). Nothing is written to disk. Entries of subtrees with TS expressions are marked not persistable (`persistableKeys()` skips them), because expression source cannot be hashed reliably across runs.

## Encoding
| codec | encoder (fallback) | file | alpha | audio |
|---|---|---|---|---|
| h264 (default for .mp4) | libx264, CRF 18, medium, closed GOP | .mp4 .mov .m4v | no | AAC |
| h264-nvenc | h264_nvenc (libx264) | .mp4 .mov .m4v | no | AAC |
| hevc / hevc-nvenc | libx265 / hevc_nvenc (libx265), `hvc1` tag | .mp4 .mov | no | AAC |
| av1 / av1-nvenc | libsvtav1 10-bit / av1_nvenc (libsvtav1) | .mp4 .webm .mkv | no | AAC |
| vp9 (default for .webm) | libvpx-vp9, yuva420p | .webm | yes | Opus |
| prores (default for .mov) | prores_ks 4444, yuva444p10le | .mov | yes | PCM |
| gif | FFV1 intermediate, palettegen, paletteuse | .gif | no | none |
| png | png, rgba | directory, `name.png` or `name-%05d.png` | yes | none |

- Frames go to ffmpeg's stdin as raw RGBA (`-f rawvideo -pix_fmt rgba`) through a pool of 3 buffers. YUV outputs convert with BT.709 limited range and are tagged BT.709.
- Hardware: an NVENC encoder is used only when `ffmpeg -encoders` lists it and a one-frame trial at the real size and settings succeeds; otherwise the next encoder runs and `result.encoder.fallback` says why. Tests simulate a failing GPU with the `trial` option.
- `quality: { crf }` or `--crf`; `quality: { lossless: true }` or `--lossless` (RGB H.264 at qp 0 decodes to the exact frames; also hevc, vp9, png).
- Audio: `audio: { path, offset? }` muxes a WAV, cut to the video and started at the first rendered frame. `omni render` mixes a composition's audio graph with `@omni/audio` and passes the mix here ([audio.md](audio.md)).
- ffmpeg is found through the `ffmpeg` option, then `OMNI_FFMPEG`, then `PATH`. x264 runs with `rc-lookahead=20` and at most 8 threads (CPUs / (workers + 1) per chunk in parallel renders), which keeps a 1080p encode under 500 MB (ffmpeg's defaults used 800 to 900 MB); fewer threads cost no speed because drawing is slower than encoding.

## Parallel rendering
`workers: n` (`--workers n`) splits the range into n contiguous chunks. Each worker thread loads CanvasKit once, loads the composition from its source, renders its chunk and encodes a closed-GOP chunk (MP4 or MOV for MP4-family codecs, whose exact timescales keep frame times uniform; WebM for VP9; FFV1 for GIF). The chunks join with the concat demuxer without re-encoding, and audio is muxed during the join; PNG workers write their own numbered files. A composition with TS expressions must come from a module (`moduleSource(path)` or the CLI), since functions do not cross threads. `scripts/verify-chunks.ts` checks a module renders the same with 1 and n workers.

### Worker modules
A worker thread starts with nothing registered. Before it loads its composition, each worker imports the **worker modules**, in registration order, then the composition's module when it comes from one. A package that registers node types, drawers, a layout pass, a theme resolver or asset loaders adds the module that does it, from its entry:
```ts
import { registerWorkerModule } from '@omni/render';
registerNodeType(MY_TYPE); registerCustomDrawer(MY_DRAWER);
registerWorkerModule(import.meta.url);   // absolute URL; repeats ignored; a no-op list in browsers
```
- `@omni/text`, `@omni/layout`, `@omni/speech`, `@omni/vector`, `@omni/vector/node` and `@omni/math` do this, so importing a package is enough for `render(ir, { workers: n })` with an in-memory composition. `workerModules()` lists what workers will import.
- Drawer `prepare` hooks run in every worker's renderer, so data: assets (Lottie) are parsed per worker. Node-side asset loaders (`registerAssetLoader((ir, { baseDir }) => ...)`) run in `createFrameRenderer`, in the main thread and in each worker: `@omni/vector/node` registers one that reads file-backed Lottie and LUT assets (relative to `assets.baseDir`). Bytes given only with `provideAsset` stay in the thread that got them; use a file or a data: asset for parallel renders.
- Before loading the composition, a worker checks it has every non-built-in node type the composition uses and, when nodes have `layout` input, the layout pass, and, when the composition has a theme, the theme resolver. A missing one throws [`OMNI_RENDER_WORKER_MODULE`](errors.md#omni_render_worker_module), naming the type, the node and the package that registered it in the main thread (core records each registration's module from the call stack: `NodeType.origin`, `registry.layoutPassOrigin`).
- Still per thread: a `draw()` node's function and an expression language (`@omni/scene` installs "omni" without adding itself yet), so render those from a module.

## Presets and measurements
- `PRESETS`: 16:9 at 720p, 1080p (24, 25, 30, 60 fps), 1440p and 4K; 9:16 at 720x1280 and 1080x1920 (30, 60); 1:1 at 720 and 1080; 4:5 at 1080x1350. In an id the number is the short side: `9:16-1080p30` is 1080x1920.
- Output size and frame rate may differ from the composition's: the size must keep its aspect ratio (it is scaled as vectors), and any frame rate works because time is in seconds.
- Every render reports `wallMs`, `msPerFrame`, `framesPerSecond`, per-frame draw times (`frameMs`: mean, p50, p95, max), `peakRssBytes` (this process, sampled), `ffmpegPeakRssBytes` and `ffmpegConcurrentRssBytes` (from `-benchmark`), the encoder choice and layer cache hits.

## Browser
`@omni/render/browser` (also what bundlers pick for `@omni/render` under the `browser` export condition) runs the same drawing code in pages and workers. It imports no Node module: `tsconfig.browser.json` checks it without Node types, and Biome checks it too. Playback is [`@omni/player`](player.md).
```ts
import { createBrowserRenderer, exportVideo, loadCanvasKit } from '@omni/render/browser';
import { loadFonts } from '@omni/text/browser';
await loadCanvasKit({ wasmUrl: '/canvaskit/canvaskit.wasm' });  // serve canvaskit-wasm/bin/full/canvaskit.wasm
await loadFonts({ baseUrl: '/fonts/' });                         // a copy of packages/text/fonts, for text
const r = await createBrowserRenderer(ir, { backend: 'webgl', canvas, assets: { baseUrl: '/scenes/' } });
r.showFrame(42);                  // draw on the canvas; r.render(42) gives RGBA, await r.hash(42) a SHA-256
r.showTime(1.234);                // any time, on or off the frame grid
const mp4 = await exportVideo(r, { audio: mix.audio });   // { bytes, codec, codecString, frames, msPerFrame }
```

| backend | what draws | parity with Node |
|---|---|---|
| `webgl` (default) | `WebGLBackend`: Skia Ganesh on WebGL2, one context per surface, no MSAA (Skia antialiases), a preserved drawing buffer, layer images as GPU render targets | SSIM 0.9992 or more on every sampled frame, on three GPUs |
| `raster` | `BrowserRasterBackend`: Node's raster backend (premultiplied RGBA in WASM memory), shown with `putImageData` | byte-identical |

- Use `raster` when the bytes must equal an export or a golden hash; `webgl` for speed (a 1080p spine/type frame takes 6.8 ms to submit and 18.5 ms with readback on the GPU, against 29 ms on the CPU).
- CanvasKit's stock `MakeSWCanvasSurface` is not used: its memory is unpremultiplied, and 90 to 95% of sampled frames differed from Node's by up to 3 levels (SSIM 0.99993 or more).
- `canvas`: draw into a page's canvas (the output size defaults to its pixel size). WebGL draws on it; raster copies each frame in (`present()`, done by `showFrame` and `showTime`). Without a canvas, frames go to an OffscreenCanvas.
- A WebGL context loss throws `OMNI_RENDER_WEBGL` on the next draw; make a new renderer. `hasWebGL2()` and `glRenderer(gl)` report what the page has.
- Assets: relative sources resolve against `assets.baseUrl` (default the page) and are fetched; `data:` URIs decode in place; `file:` URLs and drive paths are refused. A declared `sha256` is checked with SubtleCrypto. `assets.load` replaces fetching.
- Hashes: `frameDigest(rgba)` (SubtleCrypto, async; both entries) equals `frameHash`. `drawTime(t)` and `frameAt(t)` serve players.

### Export (R4.3)
WebCodecs `VideoEncoder` through Mediabunny 1.66 (MPL-2.0, unmodified), muxed to MP4 in memory with `fastStart`. Codecs are tried in order (`codecs`, default avc, vp9, av1); the bitrate defaults to 0.1 bit per pixel per frame (16.6 Mb/s at 1080p30); key frames every 2 s. Frames are converted in JS to BT.709 limited-range I420 and tagged so, as the Node encoder does, so colors never depend on the browser's RGB conversion. `audio` (planar float at 48 kHz) is encoded with AAC, or Opus where there is no AAC encoder (Chromium on Linux). Measured on the dev machine, WebGL on the GTX 1650 Ti: spine/shapes, 300 frames at 1080p30, 42 to 44 ms per frame (12.6 to 13.1 s over two runs), H.264 High (`avc1.640028`); ffprobe reads 300 frames at 30/1, BT.709, and decoded frame 150 has SSIM 0.9965 against Node's frame. spine/sound with its mix: 37 to 38 ms per frame, Opus 48 kHz stereo.

### Parity (R3.2)
`pnpm -F @omni/examples parity:browser` bundles `examples/browser/page.ts`, serves it from 127.0.0.1, and drives one headless Chromium per GPU setup through [`@omni/parity`](../../packages/parity/README.md). Every 15th frame plus the golden frames (60 frames) of each reference scene is compared with the Node frame. Results go to `out/browser/result.json`, with the worst frame, Node's and a difference image per run. Chromium 156 (Brave 1.98), canvaskit-wasm 0.42.0, minimum and mean SSIM:

| scene | NVIDIA GTX 1650 Ti | Intel UHD (Mesa) | SwiftShader | raster |
|---|---|---|---|---|
| spine/shapes | 0.99945 / 0.99951 | 0.99971 / 0.99978 | 0.99968 / 0.99976 | identical (21/21) |
| spine/type | 0.99963 / 0.99970 | 0.99983 / 0.99991 | 0.99989 / 0.99998 | identical (18/18) |
| spine/sound | 0.99921 / 0.99926 | 0.99959 / 0.99964 | 0.99960 / 0.99965 | identical (21/21) |
| spine/vector (T9, every 60th frame and its goldens) | not measured | not measured | 0.99961 / 0.99983 | identical (11/11) |
| spine/math (T10, every 60th frame and its goldens) | not measured | not measured | 0.99880 / 0.99914 | identical (12/12) |

WebGL differs at antialiased edges (up to 89 levels on a few pixels) and by a level in gradients (3 to 33% of pixels). Headless Chromium on Linux gets WebGL2 with `--use-angle=gl-egl` (a GPU; `__EGL_VENDOR_LIBRARY_FILENAMES` picks NVIDIA's EGL) or `--use-angle=swiftshader --enable-unsafe-swiftshader`. On this machine `/usr/bin/brave` is a wrapper that appends desktop flags (X11, ANGLE on Vulkan) which leave headless Chromium without WebGL, so the harness runs `/usr/lib/brave-browser/brave`. Brave adds noise to canvas and Web Audio readback unless fingerprinting is allowed, so harness profiles allow it.
