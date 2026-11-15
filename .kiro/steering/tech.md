---
inclusion: always
name: tech
description: Stack, licenses, determinism rules, secrets and machine limits for Omni
---

# Tech

## Stack
- TypeScript in strict mode, ESM only, Node 22 or newer, pnpm workspaces. Vitest with fast-check for property tests. Biome for lint and format.
- Drawing: CanvasKit (`canvaskit-wasm`, BSD-3-Clause). The same drawing code runs in Node (CPU raster) and in browsers (WebGL2, or CPU raster when exact parity matters).
- Text: CanvasKit Paragraph, which bundles HarfBuzz and ICU. Fonts are OFL only, committed with their license files and pinned by SHA-256.
- Layout: `yoga-layout` (MIT) for flexbox, `kiwi.js` (BSD-3-Clause) for relations.
- Math: MathJax 4 (`@mathjax/src`, Apache-2.0), TeX to SVG paths.
- Media: ffmpeg as an external process in Node. WebCodecs with Mediabunny (MPL-2.0, used unmodified) in browsers.
- Physics: `@dimforge/rapier2d-deterministic` (Apache-2.0) for rigid bodies; Omni's own fixed-step integrators for everything else.
- Others: Shiki (MIT) for code, `@dagrejs/dagre` (MIT) for diagram layout, `d3-geo` (ISC) for maps, `dbus-next` (MIT) and `obs-websocket-js` (MIT) for desktop, `@noble/hashes` (MIT) for content hashes, `onnxruntime-web` (MIT) for voice activity detection.
- Studio: Cloudflare Workers, D1 and R2, and the Workers AI binding for models.

## Licenses
- Allowed: MIT, BSD, ISC, Apache-2.0, BlueOak-1.0.0, OFL for fonts, and MPL-2.0 used unmodified.
- Not allowed: GPL, AGPL, SSPL, BUSL, non-commercial licenses, or no license.
- Add every new dependency to `THIRD_PARTY_LICENSES.md` in the same commit.

## Determinism
- Code that evaluates or draws frames never calls `Date.now`, `performance.now`, `Math.random` or timers. Randomness comes from the seeded `rng(seed, nodeId, prop)`.
- Simulations step at a fixed rate from t = 0 and store checkpoints. Seeking never depends on playback history.
- Same IR, same package versions, same backend and same JS engine must give byte-identical frames.
- Across backends: the browser CPU raster backend is byte-identical to Node, and WebGL2 matches with SSIM of at least 0.998 (R3.2, measured in T5).

## Secrets
- Keys live in Worker secrets or in the user's environment. They never appear in code, tests, fixtures or logs.
- Never open `.env`, `.dev.vars` or credential files, in this repo or any other.

## Dev machine limits
- Intel i7-10750H (12 threads), GTX 1650 Ti with 4 GB, 11 GB of RAM with about 3 GB free, KDE Plasma 6 on Wayland.
- ffmpeg n9.0.1 offers libx264, h264_nvenc, hevc_nvenc and libsvtav1. h264_nvenc works on this GPU (measured in T2). Keep the detect, trial and fallback path for other machines.
- Headless Chromium: `/usr/bin/brave` works as a Chromium binary. A Playwright Chromium download is also fine.
- Run one heavy process at a time. Vitest uses at most 2 workers.
