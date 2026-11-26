# Build log

Newest entries at the bottom. Each entry: task, date, what was built, decisions, measurements, follow-ups.

## T0, 2026-11-14 (conductor)
- Wrote the spec (`.kiro/specs/omni/requirements.md`, `design.md`, `tasks.md`), the steering files, `AGENTS.md` and research notes.
- Decisions D1 to D10 recorded in the requirements. The owner said "skip grill, start", so every open recommendation was taken as accepted.
- Dev machine checked: 12 threads, GTX 1650 Ti, 11 GB RAM with about 3 GB free, ffmpeg 8.1 with NVENC encoders listed, Node 26.8, pnpm present, `/usr/bin/brave` as the headless Chromium.
- Dependency licenses checked on npm: canvaskit-wasm BSD-3-Clause, yoga-layout MIT, kiwi.js BSD-3-Clause, @mathjax/src Apache-2.0, mediabunny MPL-2.0, @dimforge/rapier2d-deterministic Apache-2.0, shiki MIT, @dagrejs/dagre MIT, d3-geo ISC, dbus-next MIT, obs-websocket-js MIT, @noble/hashes MIT, onnxruntime-web MIT, fast-check MIT, vitest MIT, @biomejs/biome MIT or Apache-2.0.

## T1, 2026-11-15 (Opus 5.5, max)
Built:
- Workspace: root `package.json` (private, pnpm 11.6), `pnpm-workspace.yaml` (`workspaceConcurrency: 1`), `tsconfig.base.json` (strict, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`), `biome.json`, `vitest.shared.ts` (`maxWorkers: 2`), `LICENSE` (Apache-2.0 fetched from apache.org, SHA-256 cfc7749b...), `scripts/licenses.mjs` and `THIRD_PARTY_LICENSES.md`.
- `packages/core`: IR types (`src/ir/types.ts`) with a generated JSON Schema (`schema/ir.schema.json`, `pnpm -F @omni/core gen:schema`); canonical JSON, BLAKE3 IR, node (Merkle) and subtree hashes; the node-type registry with group, rect, ellipse, path and image; TS builders; keyframes, tweens, the cubic-bezier solver (Newton 8, bisection 20), 36 named easings plus parameterized bezier, steps, back and elastic; closed-form springs with computed settle times; time ops (shift, rate, speed ramp, loop with ping-pong, hold, remap) and helpers (delay, speed, speedRamp, loop, hold, remap, stagger, sequence, nest); PCG32 rng seeded by BLAKE3 of (seed, nodeId, prop); TS expressions; anchors with an anchor table, TimeRef resolution, scopes and `resolveAnchors` hooks; drivers; `prepare`/`evaluate`/`evaluateFrame` returning FrameState; `OmniError` with 25 codes; `withPurityGuard` in `@omni/core/test-utils`.
- Docs: `docs/agents/INDEX.md`, `docs/agents/core.md`, `docs/agents/errors.md`, `packages/core/README.md`, and a Development section in `README.md`.

Checks (all pass): `pnpm install`, `pnpm -r typecheck`, `pnpm -r test` (18 files, 151 tests, 7.7 s), `pnpm lint`, `pnpm check:licenses`. Property tests P1, P2 (non-simulation nodes), P6 and P11 run through `checkProperty`, which enforces at least 200 runs and prints the seed on failure; I also ran them 5 more times with fresh seeds. A negative run of the license script with BlueOak removed from the allowlist exited 1 and listed the 5 packages.

Decisions:
- TypeScript 7.0.2 (the native compiler, `latest` on npm) type-checks the workspace: a planted type error was caught, and a full check takes 0.6 s. TS 7 has no JS compiler API, so schema generation uses ts-json-schema-generator 2.9.0, which brings its own TypeScript 5.9.3.
- Build approach for the monorepo: packages export TypeScript source (`"exports": { ".": "./src/index.ts" }`) with no build step. Node 22.18+ strips types natively, so sources use `.ts` relative imports, `import type` and erasable syntax only. `test/node-import.test.ts` imports `@omni/core` in plain Node to prove it. Publishing will need a compile step later.
- `workspaceConcurrency: 1`, so `pnpm -r test` never runs two Vitest processes (2 workers each) at once.
- Biome 2.6.7 also formats Markdown. It reformatted the spec, steering and progress files and broke the steering front matter, so I restored those files from T0 and excluded `**/*.md` from Biome.
- Licenses: BlueOak-1.0.0 (glob, minimatch, lru-cache, minipass, path-scurry, all dev-only via ts-json-schema-generator) is permissive and MIT-like but not named in tech.md; the script allows it with a comment, pending owner confirmation. 0BSD (tslib) counts as BSD; MPL-2.0 (lightningcss via Vite) is used unmodified. The script is `pnpm check:licenses` because `pnpm licenses` is a pnpm built-in.
- IR additions to design section 3: `Node.time` (time ops), `Anchor.end` (for `edge: 'end'`) and `Anchor.scope` (the timeline an anchor's time is measured in; nested compositions scope theirs to the nest group).
- Props: constants are raw JSON; animations are objects with `kind` (`const` wraps a constant object that has a `kind` key). A keyframe's easing shapes the segment arriving at it; easing defaults to linear in the IR and the `tween()` builder writes `cubic-in-out`. Booleans, enums and strings switch at the end of a segment. Colors blend in premultiplied OKLab; `null` paints fade.
- Space: canvas origin top-left, y down; rect, ellipse and image are centered on their local origin; path uses its own coordinates. `originX/originY` is a pivot that does not move the node (CSS transform-origin semantics).
- Time: a node's keyframes, tweens, springs, expressions and `window` all use its local time (after its own time ops), so windows travel with delay, stagger and sequence. Anchor references map forward from the anchor's scope through the time ops to the use site, and all of them resolve in `prepare`, so an unresolved anchor fails at any t.
- Expressions keep `{ kind: 'expr', lang: 'ts', src }` in JSON with the function attached at runtime; parsed TS expressions throw `OMNI_CORE_EXPR_UNBOUND`. `ctx.rng` restarts per evaluation; `ctx.rng.fork(ctx.frame)` gives per-frame values.
- Springs snap to their target at the settle time, which comes from an envelope bound with a 1e-6 relative margin (found by the P6 property: rounding put a critically damped spring 9e-18 outside precision).
- FrameState: leaf ops carry world matrix, local geometry, resolved fill and stroke (dash, trim), opacity and blend; `begin`/`end` appear only for group opacity, blend modes and clips; image fit is resolved into `dst` and `srcRect`.
- Subtree hashes cover the seed, fps, ancestor time ops, referenced anchors and assets, plus the whole IR hash when the subtree has expressions. TS expressions hash by source text, so those keys hold within one run only.

Measurements:
- evaluate on a 201-node scene with expressions in every shape: 3.0 ms per frame, prepare 4.7 ms (Node 26.8, i7-10750H). It was 8.9 ms before caching rng seed hashes per plan, building expression contexts lazily and giving each node one prop table.

Follow-ups:
- Owner: confirm BlueOak-1.0.0 as allowed and add it to tech.md, or ask for the schema generator to be replaced.
- Conductor: fold `Node.time`, `Anchor.end` and `Anchor.scope` into design section 3.
- T18: core runs only `lang: 'ts'` expressions; the JSON expression language needs a language registry hook in core.
- T21: driver smoothing (drivers are sample-and-hold now).
- T6: a nested composition's audio graph is kept in the nest group's `meta.nested.audio`.
- T2: do not persist caches across runs for subtrees with TS expressions (`subtreeHasExpressions`).
- Later: a compile-to-dist step and `publishConfig.exports` before publishing; export `checkProperty` and the IR arbitraries for other packages (needs fast-check as a dependency of the test-utils entry); per-frame `rng.fork` hashing and prop maps are the next evaluate hot spots.

## Conductor, 2026-11-15: accepted T1 and T28
- T1 re-verified on the conductor's own run: `pnpm install --frozen-lockfile`, `pnpm -r typecheck`, `pnpm -r test` (18 files, 151 tests), `pnpm lint` and `pnpm check:licenses` all pass. Core source has no wall-clock or random calls outside test utilities. The spring solver is closed form, and the P1 test compares fresh, cloned and prepared evaluations under the purity guard.
- BlueOak-1.0.0 (permissive; glob, minimatch and related dev tools) added to the allowed licenses in `tech.md`.
- T1's IR additions (`Node.time`, `Anchor.end`, `Anchor.scope`) recorded in design section 3.
- T28 re-verified in the Neurawaves repo on `dev-keys` (`b821704`): `npm test` 760 of 760, `npm run check` ok, owner's untracked `.kiro/` and `scripts/set-google-oauth.sh` untouched. Read `api-keys.js` and `api-key-auth.js`: keys are stored as HMAC under a secret pepper, unknown and revoked keys get one identical 401, the cap is checked and incremented in one statement, and browser headers are refused.
- New task T28b: a client that closes a speech stream early is billed 0 credits while the provider has already charged. This matters for live mode, which closes streams on every interruption.
- Next wave: T2 (Opus max) and T28b (Opus xhigh), in different repos.

## T2, 2026-11-15 (Opus 5.5, max)
Built:
- `packages/render` (`@omni/render`): the CanvasKit loader (`canvaskit-wasm/full` 0.42.0, the latest on npm, which has Paragraph and Skottie; the default build lacks Skottie); the `Backend` interface and `NodeRasterBackend`; the draw-list executor (matrices, path, rect and ellipse clips in device space, `saveLayer` with opacity and all 17 blend modes bounded by content boxes, solid and linear, radial and conic gradient fills and strokes, caps, joins, dashes, trims with wrap-around, images with nearest, linear and cubic sampling, custom drawers by kind, off-canvas culling); SHA-256 frame hashes; the layer cache (`LayerCache`, `planLayers`, `selectLayers`); the ffmpeg encoder (raw RGBA pipe, codec presets for libx264, h264_nvenc, libx265, hevc_nvenc, libsvtav1, av1_nvenc, VP9 with alpha, ProRes 4444, GIF with palettegen and paletteuse, PNG sequences, lossless RGB H.264; WAV mux with Opus, AAC or PCM by container); hardware detection, one-frame trial and fallback; parallel chunk rendering in `worker_threads` with concat joins; format presets; render stats; 20 `OMNI_RENDER_*` errors in `docs/agents/errors.md`; `scripts/verify-chunks.ts`.
- `packages/agent` (`@omni/agent`, `bin: omni` -> `bin/omni.ts`): `omni render <module.ts> -o <file> [--codec] [--workers] [--frames a-b] [--preset] [--audio] [--crf] [--lossless] [--background] [--no-cache] [--export] [--hashes] [--json]` and `omni presets`. Root script `pnpm omni`.
- `examples` (`@omni/examples`, now a workspace package so scene modules resolve `@omni/*`): `spine/shapes.ts` (10 s, 1080p30: backdrop gradient, glow and dot field, an accent bar, staggered spring bubbles and cards, a clipped image with a push-in and a dashed ring, a conic-gradient star, trimmed and dashed waves, TS expressions), `spine/make-tile.ts` (draws `assets/tile.png` with CanvasKit), golden hashes in `test/golden/spine-shapes.json`.
- Docs: `docs/agents/render.md`, INDEX, errors, a conic and gradient note in `core.md`, READMEs for render, agent and examples, the root README command.

Checks (all pass): `pnpm install --frozen-lockfile`, `pnpm -r typecheck`, `pnpm -r test` (core 151, render 103, examples 3, agent 9), `pnpm lint`, `pnpm check:licenses` (65 packages; canvaskit-wasm and @webgpu/types are BSD-3-Clause). Properties at 200+ runs: P1 at byte level (random compositions from core's arbitraries, cold vs warm vs 4 KB-cache renderers, under the purity guard, with guards against a vacuous pass), LRU byte bound, trim spans, chunk splits, unpremultiply. A test reads every `op: '...'` literal in core's `frame-state.ts` and fails when one has no drawer; `OP_HANDLERS` is also typed over `DrawOp['op']`. Done-when evidence: the scene renders to MP4 with libx264 and with h264_nvenc (also hevc_nvenc on 90 frames); NVENC passed its trial here, and the fallback is tested with a failing trial and with an unlisted encoder; frames 0, 75, 150 and 299 match the committed hashes and a second render in reverse order is byte-identical; `verify-chunks.ts` on the scene: 1-worker and 2-worker lossless renders give identical renderer hashes and both files decode to exactly those 300 frames, with timestamps within 0.001 ms. I looked at a frame sheet and full frames in `out/spine/`.

Decisions:
- Surfaces are premultiplied `MakeRasterDirectSurface` memory owned by the backend. CanvasKit's `MakeSurface` is unpremultiplied: a translucent fill was 13 times and an image blit 30 times slower. Output frames are unpremultiplied RGBA; opaque frames are copied as they are, others are unpremultiplied in JS (`round(c * 255 / a)`). The frame hash is SHA-256 of those bytes.
- Decoded images come back unpremultiplied (16 ms to blit a 512x512 image), so assets are converted once to premultiplied, or typed opaque when every pixel is, with mipmaps. `linear` is bilinear on the nearest mipmap level, as fast as plain bilinear; trilinear was 2 to 5 times slower in WASM.
- Layer cache: Skia's per-pixel pipeline is slow in this WASM build (gradients 26 ns per pixel, resampled images 55 ns), so caching pays. A candidate is a node with children; it draws from a cached image at frame f when its ops at f + 1 are identical (settled), no blend mode in it reaches the backdrop (isolated), and a cost model calibrated on this machine says drawing costs over 1.25 times the blit. Every condition is a pure function of the IR and f, so render order, seeking, chunking and budgets never change bytes (tested). Turning the cache off can change edge pixels by up to 2 levels (tested bound). Keys are BLAKE3 of the ops' JSON, the device transform and the canvas size, not the IR subtree hash, so they hold whatever produced the content. Fully opaque layers are typed opaque and copy in 1.0 ms instead of 6.4 ms at 1080p. The cache is an in-memory LRU bounded by bytes (128 MB per renderer); nothing is persisted, and entries of subtrees with TS expressions are marked not persistable (T1 follow-up).
- Drawing semantics, documented in `render.md`: gradients interpolate in premultiplied sRGB (CSS); conic `angle` is degrees from 12 o'clock, clockwise (CSS); trims cut before dashes and wrap with an offset; ellipse strokes start at 12 o'clock, rect strokes at the top-left corner, both clockwise.
- Encoding: RGB to BT.709 limited-range YUV with `setparams`, because ffmpeg 9 dropped the primaries and transfer tags given only as output options. x264 runs with `rc-lookahead=20` and at most 8 threads (CPUs / (workers + 1) per chunk): ffmpeg's defaults used 801 MB in the first render of the scene (907 MB on a test pattern), now 468 to 484 MB, with no speed loss since drawing is the bottleneck (3, 4 and 5 threads per chunk measured within 5%).
- Chunks: MP4 or MOV for the H.264, HEVC and AV1 codecs, ProRes in MOV, VP9 in WebM, GIF as FFV1 in MKV. An ffmpeg experiment showed MKV chunks join with 33 and 34 ms frame steps (millisecond timescale), while MP4, MOV and MPEG-TS stay uniform. GIF is two passes over a lossless intermediate, so memory stays flat where a one-pass split would buffer every frame.
- A composition with TS expressions reaches workers as a module that each worker imports; others travel as canonical JSON. `--frames a-b` is inclusive. A fixed-size composition is scaled to a preset with the same aspect ratio; a module that exports a function gets `{ preset, aspect, width, height, fps }`.
- The machine has ffmpeg n9.0.1 (tech.md says 8.1) with h264_nvenc, hevc_nvenc and av1_nvenc listed; h264 and hevc NVENC work on the GTX 1650 Ti (driver 610.57).
- Render tests import `checkProperty` and the IR arbitraries from `packages/core/test/` by relative path.

Measurements (reference scene, 300 frames, 1920x1080 at 30 fps, wall time including startup, encode and join; 2 to 3 runs each):
- libx264, 1 worker: 31.6 to 34.4 ms per frame, 29.0 to 31.7 fps, draw p50 25.7 to 27.6 ms; peak RSS 289 to 300 MB (node) + 468 to 484 MB (ffmpeg).
- libx264, 2 workers: 23.7 to 25.4 ms per frame, 39.4 to 42.2 fps, draw p50 32.8 to 34.0 ms; peak RSS 505 to 529 MB (node, both workers) + 768 to 865 MB (two ffmpegs), about 1.3 GB in total.
- h264_nvenc: 1 worker 32.9 ms per frame, 30.4 fps, 316 MB + 361 MB; 2 workers 22.8 ms per frame, 43.8 fps, 529 MB + 716 MB.
- CanvasKit: 8,242,911-byte WASM, 38 ms to load (about 55 ms per worker when two load at once). Per frame at frame 200: evaluate 5.9 to 7.1 ms (1.1 ms without the static dot field), the resampled image 20.7 ms; the cached backdrop would cost 106 ms to draw each frame and is copied in 1.0 ms.
- Two workers give 1.3 to 1.45 times one: each worker's draws slow by 15 percent (NVENC) to 23 to 28 percent (x264) when both run, which points at shared cores and turbo limits on this 6-core laptop CPU rather than the encoder.

Follow-ups:
- Core: evaluation re-runs static subtrees every frame (the reference scene evaluates in 5.9 ms with its 312 static dots and 1.1 ms without them); `prepare` could keep the ops of fully constant subtrees.
- Core: export `checkProperty` and the IR arbitraries from `@omni/core/test-utils` (render imports them by relative path).
- Conductor: design section 5 says layer caches key on "IR hash and inputs"; T2 keys on the content of the evaluated ops. Update the design text, and tech.md's ffmpeg version (n9.0.1).
- T3: register the text drawer with `bounds`, and tune `LAYER_COSTS.customPx` with real text.
- T5: browser backends reuse `src/draw` and `src/cache`; frame hashes need SubtleCrypto and the same JS unpremultiply.
- T8: video frames drawn as image ops must carry the frame time in the op, so cached layers never go stale.
- T9: effects, blur and runtime effects in the executor; Skottie is already in the loaded build.
- T19: a persistent cache must skip non-persistable layer keys and key on asset bytes as well.
- T6: render muxes one WAV file; mixing the composition's audio graph comes with the audio engine.
- Later: more chunks than workers (a work queue) for long renders; 10-bit H.264 or dithering if gradient banding shows in QA (AV1 is already 10-bit).

## Conductor, 2026-11-15: accepted T2 and T28b, moved to task worktrees
- T2 re-verified on the conductor's run: install, typecheck, tests (core 151, render 103, examples 3, agent 9), lint and licenses pass. `pnpm omni render examples/spine/shapes.ts --workers 2` made a 300-frame 1920x1080 30 fps H.264 file in 7.5 s (40 fps), peak 529 MB node and 790 MB ffmpeg. A six-frame contact sheet looked right: cards, dots, the image, star, wave and gradient line all drew correctly.
- T28b re-verified in the Neurawaves repo: `npm test` 767 of 767, `npm run check` ok.
- Corrected `tech.md` (ffmpeg is n9.0.1, and h264_nvenc works here) and design section 5 (how the layer cache really works). Added T1b (static evaluation caching and exported test helpers) from T2's follow-ups, and filled in T6's details.
- Process change: tasks that run in parallel now get their own git worktree and branch under `/home/hassenhamdi/.kiro/crew/workspace/omni-worktrees/`. Each agent writes `docs/progress/entries/T<id>.md` instead of editing STATUS, LOG and tasks.md, and the conductor merges. Rules are in `agent-loop.md`.
- Next wave: T3 (text, Opus max) and T6 (audio, Opus max) in parallel.

## Conductor, 2026-11-15: accepted and merged T3
- Merged `task/t3-text` into `build` as `7190bad`. The full entry is in `docs/progress/entries/T3.md`.
- Re-verified on the conductor's run: typecheck exit 0, `@omni/text` 85 tests, examples 6 tests, lint, licenses. Rendered `examples/spine/type.ts` with 1 worker: 240 frames in 4.6 s (51.7 fps), peak 316 MB node and 518 MB ffmpeg. Looked at frames 60 and 239: the Arabic line joins and reveals from the right, the mixed line reads جرّب, Omni Studio, then the rest with "14" in place, and auto-fit and path text draw correctly.
- New task T2b from T3's follow-ups: in-memory compositions rendered with 2 or more workers lose text, because workers never import `@omni/text`.
- T4 (layout) is now ready.

## Conductor, 2026-11-15: accepted and merged T6
- Merged `task/t6-audio` into `build` as `dbf64fa`. biome.json, `docs/agents/INDEX.md`, `docs/agents/errors.md` and `examples/README.md` conflicted with T3; both sides were kept. The full entry is in `docs/progress/entries/T6.md`.
- Gates on the merged branch: typecheck, 449 tests across core, audio, render, agent, text and examples, lint and licenses all pass.
- Conductor's render of `examples/spine/sound.ts`: H.264 plus 48 kHz stereo AAC, 10.0 s. ffmpeg's ebur128 reads -14.1 LUFS integrated and -0.9 dBFS peak, against Omni's own -14.0 LUFS and -1.0 dBTP.
- The host's spawn gate paused for severe memory pressure once during the T3 and T6 wave. Waves stay at two agents, and briefs keep asking for one heavy command at a time.
- T7 details filled in, and T5 gained T3's and T6's browser follow-ups. Platform loudness rows that T6 marked unverified are a conductor research item.
- Put the Neurawaves checkout back on `main`, where the owner left it; `dev-keys` is unchanged.
- Next wave: T7 (speech, Opus max) and T5 (browser backend and player, Opus xhigh), the path to live mode.

## Conductor, 2026-11-15: accepted and merged T5
- Merged `task/t5-browser` into `build` as `709889d`, with no conflicts. The full entry is in `docs/progress/entries/T5.md`.
- Re-verified in the T5 worktree: typecheck exit 0; render 113, player 19, parity 7, text 86 and core 153 tests; lint; licenses.
- R3.2 updated from T5's measurements: the browser CPU raster backend is byte-identical to Node, and WebGL2 must reach SSIM 0.998 (the measured minimum is 0.99921). `tech.md` points to it.
- T5 found that P9's true-peak property fails for one seed in T6's limiter. The conductor reproduced it on `build` (`OMNI_FC_SEED=1703477594`), so it is a real limiter overshoot and not a flaky test. New task T6b fixes it, and also makes the worklet test's fake scope match a real AudioWorkletGlobalScope (T5 had to add a UTF-8 helper because the real one lacks `TextEncoder`).
- Known limit: browser MP4 export on Linux uses Opus audio, since Chromium there has no AAC encoder. Node renders use AAC.
- T21 now also carries player audio output and a fetch-based audio asset loader.

## Conductor, 2026-11-15: accepted and merged T7
- Merged `task/t7-speech` into `build` as `8a7400b`. One conflict, in `examples/package.json` (scripts and dependencies from T5 and T7); both sides kept. The full entry is in `docs/progress/entries/T7.md`.
- Full gates on the merged branch: typecheck, 598 tests across 9 packages, lint, licenses and a frozen-lockfile install all pass.
- Conductor's renders of the narration scene in English and Arabic: H.264 1080p30 plus AAC 48 kHz stereo, 12.0 s each, about 73 fps with 1 worker, normalized to -14.0 LUFS. Frames 150 and 300 of each look right: shapes appear on their cue words, the caption highlights the word being spoken, the cue timeline marks each fired cue, and the Arabic version mirrors the layout and timeline and runs its caption right to left.
- This is the first end-to-end proof of the core claim: visuals pinned to spoken words, re-timed automatically when the narration is re-voiced in another language.
- Spec updates: the cue syntax T7 built (quoted arguments, `ms` offsets, more escapes, turns only at line starts) is now in design section 14, and `structure.md` allows network calls from speech's Node-only Neurawaves adapter.
- New task T7b: verify against the real Neurawaves voices once the owner deploys the keys. New owner item: review the default spoken-text guard word lists.
- Next wave: T6b (limiter fix, Opus xhigh) and T4 (layout, Opus xhigh).

## Conductor, 2026-11-15: accepted and merged T6b and T4
- T6b's root cause: the limiter's running-minimum queue was one slot too small, so the gain recovered early during releases longer than 32 samples. The fix is a one-line capacity change. The worklet test now runs in a deny-by-default scope matching Web Audio API 1.1, and fails if `TextEncoder` comes back.
- Conductor found that under the original failing seed, T6b's new running-minimum property failed its own vacuity guard (44 long rises against a required 50) and not the property itself. The threshold is now 20, and 25 fresh-seed runs pass. Committed on the T6b branch before merging.
- T4 adds `@omni/layout` (Yoga containers, kiwi.js relations, safe zones, the collision pass and a layout report) and a layout hook inside core's evaluation. Conductor rendered both formats and looked at the last frame of each.
- Both merged without conflicts. Gates on `build`: typecheck, 656 tests across 10 packages, lint and licenses. The vendor-name scan is clean.
- Browser re-check after the limiter change (`examples/browser/parity.ts --scenes sound --modes swiftshader`): CPU raster frames are byte-identical, WebGL SSIM is 0.99960 at minimum, and the worklet matches Node on all 480,000 frames.
- Design section 12 now records the two-stage limiter. T18 has its full details, T2b now also covers layout and speech, and T1b treats props set by layout as changing.
- New owner item: review the safe-zone rows marked measured or unverified in `packages/layout`.
- Next wave: T18 (scene JSON and expressions, Opus max) and T7a (voice bridge, Opus xhigh). The bridge key file is not present yet, so T7a's real-voice check may be marked blocked.

## Conductor, 2026-11-15: accepted and merged T7a
- Public side: `loadProvider` with `module:<path>` specs, `--provider module:` and `OMNI_VOICE_PROVIDER` in the CLI, a voice list in the provider interface, and an exported provider contract suite. Merged without conflicts. The vendor-name scan of the public repo is empty, including commit messages.
- Private bridge at `/home/hassenhamdi/.kiro/crew/workspace/omni-voice-bridge`: a local git repo with one commit and no remote. It ports the owner's Neurawaves request building, pinned-header check, event parsing and pricing, and has a mock mode that replays the wire format. The cost log is `spend.jsonl`, and there is no cap.
- Conductor's checks: typecheck, speech 110, agent 17 and examples 25 tests, and lint on `build`. The contract suite against the bridge in mock mode passes 5 of 5. My first attempt passed a bare path instead of a `module:` spec and failed, which was my mistake and not a defect. The bridge's own 21 node:test tests pass.
- The real-voice check is blocked: `~/.config/omni/voice-bridge.env` does not exist. Once it does, `node scripts/real-check.ts` in the bridge runs English and Arabic lines (about $0.003) and reports cue error.
- The bridge's rate for the expressive model with word timings ($65 per million bytes) is the agent's unverified estimate; the vendor page lists $50 after 2026-12-01. T7b should confirm it against the spend log once real calls run.

## Conductor, 2026-11-15: accepted and merged T18
- Merged `task/t18-scene` into `build` with no conflicts. `@omni/scene` adds JSON scenes driven by the node-type registry, a generated schema, a compiler that collects every error with its JSON path, code, fix hint and nearest-name suggestion, a printer, and the safe expression language (Pratt parser, closure interpreter, whitelisted functions only). Core gained `registerExprLanguage`, since T1 had left no hook.
- Full gates on the merged branch: typecheck, 721 tests across 11 packages (1 skipped without a provider module), lint, licenses and the vendor scan pass.
- The conductor broke a copy of `examples/json/shapes.json` (an invalid color and the typo `opacty`). `omni scene check` reported both in one run, with JSON paths and hints, and suggested `opacity`.
- T19 gains `omni scene print` and an MCP scene tool. T1b gains constant hashing for Omni-language expressions and image asset validation.
- First Sonnet wave (owner decision D8): T9 (vector, effects, masks and the raw draw node) and T20 (model adapters, including the chat-completions handler that T21b's hosted agent engine needs), both on Sonnet 5.5 at xhigh.

## Conductor, 2026-11-15: routing moves to Opus; T20 assessed and merged
- Owner decision (D8, second change): Sonnet lost focus on long tasks, so every task from now on runs on Opus 5.5 at xhigh. Work Sonnet produced is assessed before merging.
- T20 (Sonnet xhigh) assessed and merged. The conductor ran the gates in the worktree and again on merged `build` (typecheck, 1,034 tests across 12 packages, lint, licenses, vendor scan, all pass), and read the provider pipeline (`provider.ts`), the Workers AI provider, the redactor, the chat-completions handler and the translator. The design holds: requests are checked against capabilities before anything is sent, a stream without a terminal event is an error, credentials go through a redactor, the handler waits for the first event so refusals are real HTTP statuses, and client disconnects abort the upstream call. Mocks bind to 127.0.0.1; the main entry has no `process.env` or console use; no vendor name appears.
- Checked against the vendors' docs, closing two of the entry's unverified items: Cloudflare's Muse Ember page lists `stream_options` and `reasoning_effort` in its Chat Completions schema, and `reasoning` in its Responses schema. Anthropic's model ids are `claude-opus-5-5`, `claude-sonnet-5-5` and `claude-haiku-5-5`, and the table's prices match the pricing page (Opus $4/$20, Sonnet $2/$10, Haiku $0.10/$0.50 up to 100K prompt tokens and $0.50/$2.50 above). Still unverified: the binding's streamed Responses shape and whether Cloudflare applies Meta's long-context tier.
- Follow-ups carried to later tasks: T21b passes `effort: 'minimal'` to Ember (its Meta default is `max`) and brings its own offset-recording cue stripper; T22 adds authentication, metering and a retry around the handler; the table has no Fable 5.2 row.
- T9 (Sonnet xhigh) was stopped at a checkpoint after about 36 minutes; an Opus 5.5 xhigh run assesses that work and finishes T9 in the same worktree.

## Conductor, 2026-11-15: accepted and merged T21
- T21 (Opus 5.5 xhigh) built `@omni/live`: the `LiveEngine` interface, the Omni engine (streamed cue scripts cut into sentences, speech two sentences ahead, an audio-clock scheduler, readiness holds, barge-in, drivers, metrics, recording), a fetch speech client and handler, energy and Silero VAD adapters (no weights shipped), a browser-safe `@omni/speech/core` entry, audio output in `@omni/player`, and a demo in `examples/live`. The run was cut twice by network errors and resumed both times; every commit survived.
- Full gates on merged `build`: typecheck, 1,079 tests across 13 packages (7 skipped), lint, licenses and the vendor scan pass. The dev server binds to 127.0.0.1, and the live source has no wall-clock or random calls.
- The conductor reran the headless measurement (`node examples/live/run.ts`, Brave on SwiftShader, real AudioContext): first audio 551, 376 and 359 ms (p50 376 ms); cue error over 13 cues p50 0.4 ms, p95 4.0 ms; the audio graph went silent 85 ms after `interrupt()`; the late image waited 0.6 s and held 0.56 s. The agent's run gave p95 10.8 ms and 85 ms, so the results repeat.
- The conductor rendered the recorded session (1,305 frames at 1280x720, -15.8 LUFS, -3.0 dBTP) and looked at a 4x3 frame sheet: every cue's visual arrives in order and the height line cut by the barge-in in turn 1 returns in turn 2.
- Reading of R15.3 for the record: the 100 ms fade target is met inside the audio graph (85 ms). Heard silence adds the device's output latency (40 ms here). T22 or T23 can shorten the fade to 40 ms if the target is meant at the speaker.
- Follow-ups carried: T21b implements `LiveEngine` reusing `CueStream`, `liveScene`, `promptCard`, `summarize` and `compileRecording`; T22 puts the speech and chat handlers behind auth and the budget ledger and rate-limits `/transcribe`; stream the first sentence's audio to cut first-audio time with real voices; measure Silero on licensed weights.

## Conductor, 2026-11-15: accepted and merged T22
- T22 (Opus 5.5 xhigh) built `apps/studio`, a Cloudflare Worker:
  - judge login with PBKDF2 (100k iterations, the Workers maximum), `__Host-` HttpOnly Secure SameSite=Lax cookies stored only as SHA-256, CSRF tokens plus Origin and Sec-Fetch-Site checks, and login rate limits written before the password check;
  - a D1 budget ledger that reserves each call in one `INSERT ... SELECT ... WHERE` against the studio, user and session caps, then settles with the actual cost (an unknown cost keeps the reservation);
  - metered model and voice proxies, a Durable Object per live session with a cue WebSocket, R2 renders;
  - migrations, a judge-seeding script, a bundle guard, a repo-wide secret scan and a runbook.
  Nothing was deployed and no Cloudflare account was touched.
- Full gates on merged `build`: typecheck, 1,139 tests across 14 packages (7 skipped), lint, licenses, `check:secrets`, `check:bundle` and the vendor scan pass.
- Conductor's checks: the studio (60) and speech suites; the local smoke run (`dev:fake --smoke`: login 200 with the secure cookie, one proxied chat call 200 from the fake model, the budget read back at $0.000005 of $50); a read of the ledger, metering and auth code. The conductor also planted values into the bundle guard. A random `sk-ant` key and a vendor name were caught. A random Neurawaves key (`nwk_live_...`) was not, for two reasons: no rule matched it, and the fixture heuristic took the words in its prefix as a sign of a hand-written value. The conductor added a `neurawaves-key` rule, made the heuristic ignore known key prefixes, and added a test (`72b579d`); the repo still scans clean.
- Shared changes accepted:
  - `@omni/speech/neurawaves`, a Workers-safe entry; the adapter now uses `@noble/hashes`, already a speech dependency, instead of `node:crypto`.
  - `pnpm-workspace.yaml` skips sharp's optional `@img/*` libvips binaries, which are LGPL-3.0; Miniflare's Images binding is unused.
  - `scripts/licenses.mjs` allows CC0-1.0, a public-domain dedication more permissive than MIT, for one dev-only package under Miniflare. Recorded here for owner review, as BlueOak was.
- Defaults: the studio cap is USD 50 (D7, still open with the owner), and the per-user cap is USD 10.
- Follow-ups: T21b adds the platform's chat route with its own auth and a `Meter`, reads the summary from the Durable Object and publishes cues to it. T23 sends `x-csrf-token` and `x-omni-live-session`. The owner sets the real Neurawaves rates, voice, origin and D1 id (RUNBOOK). A cleanup job for stale reservations is a later item.

## Conductor, 2026-11-15: accepted and merged T9
- T9 began on Sonnet 5.5 xhigh. That run was stopped at a checkpoint at about 60%, with no full test run. An Opus 5.5 xhigh run then reviewed the checkpoint before building on it, and was itself cut by two network drops and resumed twice.
- The review found seven defects in the handed-over code:
  - an adjustment layer inside a mask or transition swallowed the earlier children;
  - the layer cache picked and hashed ranges inside effect scopes that the executor never drew from;
  - region adjustments erased what lay under translucent content;
  - glow light reached the backdrop;
  - the star reveal let the outgoing scene show through a translucent incoming one;
  - the draw-node cache counted bytes wrongly after an image left the store;
  - 15 lint warnings.
  While finishing, Opus also found that CanvasKit's Lottie loader reads the clock while parsing, which under the purity guard left the WASM heap broken. Drawers now have a `prepare` hook that runs outside frame code. Grain went from 550 to 343 ms per 720p frame and vignette from 440 to 55 ms.
- The merge into `build` conflicted in `biome.json`, `docs/agents/INDEX.md` and `examples/README.md` (both sides kept). The lockfile needed one peer entry regenerated (vitest's resolution now includes esbuild, which T22 added), done offline with `pnpm install --no-frozen-lockfile --offline`; a frozen install then passes.
- Full gates on merged `build`: typecheck, 1,242 tests across 15 packages, lint, licenses, secret scan, bundle guard and the vendor scan pass.
- Conductor's render of `examples/spine/vector.ts`: 300 frames at 1280x720 in 263 s (877 ms per frame, draw p95 1.55 s, peak 300 MB). A 12-frame sheet shows the hexagon-to-star morph with glow, grain and vignette, the wipe, the mask reveal of the generated SVG logo, the Lottie spinner, the plasma draw node and the LUT sweep.
- Conductor's parity run on SwiftShader: browser CPU raster identical to Node on 11 of 11 frames; WebGL SSIM min 0.99961, mean 0.99983 (target 0.998). WebGL drew a frame in 169 ms against 1,094 ms on the CPU raster.
- Follow-ups:
  - Frame-wide shaders are slow on the CPU backend (the LUT grade costs about 1 s per 720p frame). A GPU path for Node renders (headless WebGL, already 6x faster here) belongs with T31's benchmarks.
  - The purity-guard change goes to T1b.
  - T2b registers `@omni/vector` in render workers.
  - JSON scenes cannot load file-backed vector assets yet, which goes to T19.
  - Vector parity on the NVIDIA and Intel GPUs is still unmeasured.

## Conductor, 2026-11-15: accepted and merged T2b; T10 detailed
- T2b (Opus 5.5 xhigh): every render worker now imports the modules registered with `registerWorkerModule(import.meta.url)` before loading its composition. Text, layout, speech and vector register themselves, and file-backed Lottie and LUT assets load in each worker through `registerAssetLoader`. A worker that lacks a node type or the layout pass fails with `OMNI_RENDER_WORKER_MODULE`, naming the type and the package. Core records each registration's module from the call stack (`NodeType.origin`); this happens only at registration and is best effort.
- Full gates on merged `build`: typecheck, 1,256 tests across 15 packages, lint, licenses, secret scan, bundle guard and the vendor scan pass.
- The agent's measurement: `spine/vector`, 300 frames, took 264.5 s on 1 worker and 146.6 s on 3 (1.8 times faster), with framemd5 identical on all frames.
- The conductor rendered `spine/layout` to ProRes on 1 and 3 workers: framemd5 identical on all 180 frames. Three workers were no faster on this light scene (12.7 s against 13.1 s), because the encoder dominates. Parallel rendering pays off on heavy frames such as shaders and effects.
- Follow-ups: `@omni/scene` registers itself (its expression language is not covered by the check yet); math and the packs register as they add node types; the check could cover drawer kinds.
- T10 (math pack) is detailed in tasks.md and dispatched on Opus 5.5 xhigh.

## Conductor, 2026-11-15: accepted and merged T21b
- T21b (Opus 5.5 xhigh) built the hosted agent engine:
  - the generic minting contract (`docs/contracts/hosted-engine.md`);
  - `@omni/live/hosted`: `hostedEngine` on `livekit-client` 2.24.1 (Apache-2.0) with Omni's own room protocol code, paced-transcript alignment, cue firing at offsets, cancellation past an interruption, and the four client tools;
  - `CueStripper`, which cuts cues out of the model text with their offsets;
  - in the studio, minting with a per-session key and the platform's chat route.
- Full gates on merged `build`: typecheck, 1,270 tests across 15 packages, lint, licenses, secret scan, bundle guard and the vendor scan pass. The conductor reran the live (48) and studio (65) suites. The livekit-client tree is Apache-2.0, MIT and BSD-3 only.
- The conductor read the chat route:
  - the key is checked in constant time against its SHA-256;
  - an expired session or a disabled user is refused;
  - the body is capped at 1 MB;
  - the session id in `extra_body` must match;
  - the model is pinned to the studio's default;
  - a budget refusal becomes the HTTP error, because the handler waits for the first event.
- Fixture cue error (fire time minus word start), target 150 ms at p95: 49 ms with one transcript chunk per word, and 116 ms with 1 to 3 words per chunk. The real figure depends on how finely the platform paces its transcript, which T21c measures.
- The browser bundle grew from 1.3 KB to 703 KB with livekit-client. T23 should load the hosted engine only when a hosted lesson starts.
- Blocked until the owner's key file exists and T21c is done: English and Arabic end-to-end sessions, Ember's time to first token, the per-minute cost, and whether the room URL shows the platform's name.
- T21c dispatched in the private voice bridge: implement the minting contract against the platform's documented agent API, and confirm the `agent-event` and `client-event` message shapes, which T21b left as Omni defaults with `hostedProtocol` overrides.

## Conductor, 2026-11-15: T21c accepted, room protocol fixed, first real voices
- T21c (Opus 5.5 xhigh, private bridge) built the hosted-engine adapter. The platform's docs tie the model endpoint, its key and the tools to the agent, so the adapter keeps one agent whose model endpoint is a relay in the bridge, seals each session's studio route, key and extra body into the session, and the relay forwards to the studio. The conductor ran the bridge's tests (44 pass).
- Its protocol report found that Omni's defaults would have broken client tools, typed input and the interrupt button: the documented shapes are `client_tool.call` (`callId`, `toolName`, `params`), `client_tool.result` (`callId`, `result` as JSON, `isError`), `user.message` and `user.interrupt`. The conductor applied the report's vendor-neutral patch (`8bd738f`): new defaults that still read the older shapes, a protocol unit test, updated engine tests, the contract table, and the chat route reading a platform-named `<name>_extra_body`. Live 52 tests and the hosted studio tests pass. One run of the hosted studio test failed while waiting for the page's budget push; it passed three reruns and ran while memory was low (about 800 MB free). The push is best effort (`onSessionSpend` swallows errors), so a wait that times out is a test flake to watch, not a ledger error.
- Incident: the key file exists (created 09:15). The conductor's brief said there was none, so T21c ran `engine-check` expecting BLOCKED; it found the key through `src/key.ts` and minted one real session. That left an agent `omni-hosted-engine-check` and four client tools on the owner's account; the session ended before anyone joined. Reported to the owner. The conductor should have checked for the key file before dispatching.
- Findings from the real mint: the join deadline is about 5 minutes; the room host is `<platform>-agent-....livekit.cloud`, which names the platform in the page's network traffic (not in the repo or the bundle). Agent price: USD 0.035 per minute until 2026-12-31, then 0.07 (from the platform's agents page).
- First real voices (the T7a real check, run by the conductor through the bridge, USD 0.0028): English 12 words and Arabic 8 words. Cue error against the provider's word timings is 0 ms by construction. Against transcription as an independent clock: English 80 and 80 ms, Arabic 320 and 0 ms. T7b (dispatched, Opus 5.5 xhigh) adds an onset-detection clock and the decoder delay to find out whether the timings or the transcription are off, records fixtures and fixes normalization.

## Conductor, 2026-11-15: accepted and merged T10; pause requested
- T10 (Opus 5.5 xhigh) built `@omni/math`:
  - `tex` on MathJax 4, which runs synchronously at import with the 15 font ranges math needs (about 1.8 MB);
  - `morphTex`, which matches terms by id, then by LCS over glyphs;
  - the geometry construction graph with least-overlap label placement;
  - axes, grid, number line, function, parametric, implicit and vector-field plots.
  All of them emit plain path and ellipse ops, so the browser draws them as Node does. Shared changes: the core `json` prop kind takes an optional `interpolate`, and `@omni/vector` exports its path-data helpers.
- The merge conflicted in `pnpm-lock.yaml` and the generated `THIRD_PARTY_LICENSES.md`. Both were regenerated: build's lockfile plus an offline install, then `pnpm check:licenses`. The new dependencies are MathJax (Apache-2.0), `@xmldom/xmldom` (MIT) and `@isaacs/nonrecursive-glob-match` (BlueOak).
- On the merged tree, text's P12 property test failed once: its vacuity guard required more than 60 of 240 random runs to reach mask mode, and this seed gave 52. T10 had not touched text, so this was a guard that depended on the seed, the same kind as T6b's. The bound is now 30, and five reruns pass.
- Full gates on merged `build`: typecheck, 1,325 tests across 16 packages, lint, licenses, secret scan, bundle guard and the vendor scan pass.
- Conductor's render of `examples/spine/math.ts`: 360 frames in 5.3 s (68 fps, peak 304 MB). On the frame sheet, the quadratic formula's steps (start, divide by a, complete the square, take the square root, solve for x) morph with colored terms, the tangent slides along the cubic, the triangle construction adds H, h, D and E with clear labels and the area formula, and the folium of Descartes draws on.
- Conductor's parity run (SwiftShader): browser CPU raster identical on 12 of 12 frames; WebGL SSIM min 0.99880, mean 0.99914 (target 0.998).
- For owner review: the NewCM math font package is Apache-2.0, but its upstream outlines are under the GUST Font License, which is LPPL-based and permits redistribution.
- Follow-ups:
  - `omni render scene.json` and `omni scene check` should import installed packs, so JSON scenes with math nodes work from the CLI (goes to T19).
  - A layout sizer for `tex`.
  - Math parity on the NVIDIA and Intel GPUs is unmeasured.
- The owner asked to pause after the running agents finish. T7b is the last one running; no new tasks will be dispatched.

## Conductor, 2026-11-15: accepted and merged T7b; paused
- T7b (Opus 5.5 xhigh) measured cue timing against real Neurawaves house voices through the private bridge. It used a third clock, speech onsets found in the decoded audio, that is independent of both the provider's timings and transcription. Results through `narrate` replaying the recordings:
  - English: p95 53 ms over 40 words and 61 ms over 16 cues. It was 110 ms before the MP3 fix.
  - Arabic: p50 29 ms, but p95 1,669 ms over 28 words. Six words after a digit or a sentence end are 0.47 to 1.86 s off in the provider's timings; the other 22 have p95 55 ms.
  The 50 ms target is missed slightly in English and badly in Arabic.
- Causes:
  - The English 80 ms offset in the conductor's first run was the MP3 decoder delay of 51.2 ms (2,257 samples: an empty first frame, the encoder's 576 and ffmpeg's 529), rounded onto the 80 ms grid both clocks use.
  - The Arabic 320 ms outlier is most likely transcription error.
  - The bridge kept each word's first timing, but 15% of words are revised later in the stream, by up to 2 s.
- Fixes, all tested:
  - the MP3 priming delay is trimmed in the ffmpeg decoder;
  - zero-length words end where the next starts;
  - the Arabic percent sign is read;
  - the bridge keeps each chunk's final timings.
- Findings: timings keep the written text split at punctuation with symbols dropped (`3.5%` gives `3`, `5`; `10:30` gives `10`, `30`); tokens such as `1999` often get zero duration; voice directions are never timed (`[laughing]` is performed, `[whispers]` is ignored).
- 12 MP3 and 10 JSON fixtures replay offline. The conductor checked that the MP3s carry no tags and that the JSON names no vendor or voice id.
- Full gates on merged `build`: typecheck, 1,338 tests across 16 packages, lint, licenses, secret scan, bundle guard and the vendor scan pass. The bare-name grep matches only font binaries.
- Spend: USD 0.082 for T7b; the bridge's whole cost log is USD 0.085.
- T7c added: snap word starts to audio onsets when the provider's timing disagrees, numbers as words for Arabic, and the browser and Neurawaves decoder fixes.
- Paused at the owner's request. No task is running, and none is dispatched until the owner resumes.

## Conductor, 2026-11-17: resumed on Sonnet, submission path first; accepted T7c
- The owner resumed the build: the tasks the Devpost entry needs go first, and every task runs on Sonnet 5.5 (xhigh for complex or long work, high for small bounded work). D8 and the routing note in `tasks.md` record it. T15 was split, and the theme generator became T15b.
- T7c (Sonnet xhigh, 30 min) accepted and merged. Four of five deliverables done; deliverable 5 (keep the last alignment snapshot) belongs in Neurawaves' own stream decoder, because Omni's adapter only receives new words with no chunk id or revision. `snapToOnsets` covers most of the effect. Moved to the Neurawaves follow-ups.
- Agent's measurement, words after a pause against its onset clock: English p95 53 to 16 ms, Arabic 1,669 to 617 ms from numbers sent as words, then 13 ms with snapping. Partly true by construction (the same detector snaps and measures); differently tuned detectors give p95 17 to 45 ms, max 55.
- Conductor's independent check against ffmpeg's `silencedetect`, on whole recorded narrations, snapping off then on: p50 drops from 15 to 46 ms to 1 to 18 ms at three thresholds (-30, -40, -50 dB). Arabic narration p95 113 to 15 ms and Arabic numbers 771 to 21 ms at -40 dB. The remaining large maxima are the same with snapping off and on, where `silencedetect` sees no pause near the word. English narration at -30 dB is slightly worse (p95 47 to 58 ms), within the detectors' disagreement.
- Conductor's browser check of the shared MP3 priming trim: Brave 156 (Chromium) `decodeAudioData` gives the same sample counts (118,656, 137,088, 1,064,448) and first-sound positions (5,331, 5,163, 1,480) as ffmpeg's untrimmed decode on three fixtures, so the browser keeps the priming and the trim applies there as in Node.
- Gates: speech 150, audio 96, player 25, live 54, examples 41 in the worktree; agent 20, studio 65, scene 42 on merged `build`; typecheck, lint, licenses, secret scan, bundle guard (browser 706,689 B) and the vendor scan pass.
- Spend: USD 0.029 for T7c; the bridge's cost log is USD 0.114.
- Golden hashes: only the Arabic reference mix hash changed, because the fake voice seeds its noise with the text sent, which now says "أربعة" instead of "٤".

## Conductor, 2026-11-17: accepted T15; T19 split; T15b and T19 dispatched
- T15 (Sonnet xhigh, 48 min) accepted and merged with no conflicts. All eight deliverables done, nothing blocked, nine commits.
- Core change read: `compile` resolves `theme.id` through a registry theme resolver, and a node type's `themeDefaults(theme)` replace its built-in defaults only when a theme is set; a node's own prop still wins. Scenes with no theme are unchanged (every spine golden matches).
- Conductor's checks: a sheet of the ten gallery stills, viewed (all distinct and legible; the agent had already fixed chalk and noir captions erased by an outline); chalk frame 100 re-rendered, SSIM 0.9998 against the committed still (the gap is the downscale).
- Full gates on merged `build`: typecheck; `pnpm -r test` with 1,420 passing, after two flakes:
  - render's P1 vacuity guard failed once at exactly 0.05 layered cases (bound `> 0.05`); four reruns passed. The conductor lowered the bound to 2%, since the share is seed-dependent and sits near 5%.
  - studio's hosted-engine test hung once in workerd under full-suite load; three reruns of the studio suite passed 65 of 65. Logged for T36 to watch.
- lint, licenses, secret scan, bundle guard (browser 707,904 B) and the vendor scan pass.
- T19 split for Sonnet: T19 (command framework, today's commands, scaffolds, MCP server with ten tools, docs and error catalog) and T19b (brief, storyboard, cost preview, cache, `omni theme new`, API reference). T15b is now a library only, plus an inline IR theme so generated themes render in workers.

## Conductor, 2026-11-17: accepted T15b
- T15b (Sonnet high, 15 min) accepted and merged with no conflicts; four commits, nothing blocked, no real calls.
- Core change read: `ThemeRef` gains optional `tokens`; validation checks it is an object; `compile` hands inline tokens to the theme resolver, which validates them. `{ id }` alone behaves as before.
- Conductor's change: the generator imported `@omni/llm` from the main `@omni/themes` entry, against the layering in `structure.md`, and the studio UI will import that entry for CSS variables. The conductor moved the generator to its own entry, `@omni/themes/generate`, and checked that nothing outside `src/generate/` imports `@omni/llm`.
- The agent fixed `validateTheme` rejecting very saturated hex colors (such as `#00009c`) whose rounded OKLCH fell outside sRGB; hex is now its own source of truth, pinned by a test.
- Gates after the change: typecheck; themes 106, core 183, render 119, scene 51, examples 68 in the worktree; text 90, math 45, vector 94 on merged `build`; lint, licenses, secret scan, bundle guard and the vendor scan pass. Existing goldens unchanged.

## Conductor, 2026-11-17: accepted T19; T23 split; T19b and T23 dispatched
- T19 (Sonnet xhigh, 47 min) accepted and merged with no conflicts; six commits, nothing blocked, no real calls.
- Conductor's hands-on checks on merged `build`:
  - `omni help` and `omni doctor` (Node, ffmpeg, eight encoders, CanvasKit, 15 font families, the browser: ready).
  - `omni inspect examples/spine/layout.ts --at 2` prints 20 nodes with resolved positions, sizes, fills and layout-set props, and marks two hidden nodes with the reason. `omni why ... peak --at 2` explains that `peak` is not drawn because its opacity is 0, with its relations and opacity chain.
  - `omni init` in a temp folder, then `check`, `render` (3 s, 1280x720, clay) and `sheet`; the frames show the word reveal and underline. The starter links `@omni/core` and `@omni/text` to this checkout by symlink, because the packages are not published; T35 and T36 must cover how judges get them.
  - An MCP stdio session: initialize, `tools/list` returns the ten tools, `omni_check` on `examples/json/shapes.json` returns ok with structured content.
  - Read `inProject`: paths resolve against the project and its real path, so `..` and symlinks out of it are refused (a test covers `../escape.wav`).
- `omni_exec` runs scenes in a worker thread with a timeout, a memory limit and an environment without API keys. It is not a file or network sandbox; the docs say so.
- Behavior changes: `omni voice` now rejects `--format` and `--karaoke`, which it used to ignore.
- Gates: typecheck, agent 94, examples 68, themes 106, lint, licenses (MCP SDK 1.32.2, MIT), secret scan, bundle guard and the vendor scan pass.
- T23 split for Sonnet: T23 (design system, shell, sign-in, live lesson page) and T23b (studio canvas with timeline, inspector and export, render library, theme gallery). T19b detailed into six steps.

## Conductor, 2026-11-17: accepted T19b
- T19b (Sonnet xhigh, 62 min) accepted and merged with no conflicts; seven commits, nothing blocked, no real calls. `@omni/render` unchanged: the chunk cache wraps chunk rendering in `@omni/agent`.
- Conductor's checks on merged `build`:
  - `omni render examples/spine/math.ts --frames 0-179 --disk-cache` twice: miss 4.6 s (2 chunks drawn), hit 1.6 s (2 of 2 chunks reused, 0 frames drawn), `cmp` byte-identical. `omni cache info` lists 2 chunk entries, 193 KB. `.omni/` is gitignored.
  - `omni brief init`, then `omni brief check`: 3 of 9 layers need work, 5 problems, each with a fix hint. `omni storyboard --help` states the cost estimate and the `--max-usd` default.
- Gates: typecheck, agent 187, examples 68, lint, licenses, secret scan and the vendor scan pass.
- License: TypeDoc (Apache-2.0) pulls `argparse` (Python-2.0, PSF) through markdown-it. Python-2.0 is OSI-approved and permissive, and this is a dev dependency for generating `docs/api/`; accepted like BlueOak and CC0, for owner review.
- A root `.pnpmfile.cjs` gives TypeDoc its own TypeScript 5.9, because TypeScript 7 has no compiler API. A frozen-lockfile install applies it cleanly.
- The chunk cache is opt-in because a chunked render's container bytes differ from a single-pass render (frames are identical).

## Conductor, 2026-11-17: accepted T23; T23b and T30 detailed
- T23 (Sonnet xhigh, 114 min) accepted and merged. Four commits, nothing blocked in scope, no real calls, nothing deployed. The only conflict was the generated `THIRD_PARTY_LICENSES.md`, regenerated with `pnpm check:licenses`.
- After the merge, T19's error-catalog test caught two codes T23's browser API client uses (`OMNI_STUDIO_OFFLINE`, `OMNI_STUDIO_UNKNOWN`); the conductor added both entries.
- Conductor's own UI run: a fresh `dev:fake` on 127.0.0.1:8788 with a throwaway password, then `node apps/studio/scripts/ui-check.ts`. Every scenario passed (sign-in errors, shell, themes, lessons in English and Arabic, budget spent, no microphone, a dropped connection and recovery, the hosted agent's lazy LiveKit chunk and its no-call message), axe 0 issues. Viewed: sign-in, lesson setup, an English lesson mid-turn with the spoken word marked and two cues on the strip, an Arabic lesson laid out right to left, and four 375 px dark screens.
- Seen in review, for T23b: the budget shows four decimals (`$9.9923 left`); in the Arabic lesson the English cue counter reorders ("so far · 0:03 2"); the page chrome stays English in Arabic lessons (T23 follow-up).
- T23's changes outside the studio: `@omni/live` no longer keeps an empty assistant message after a failed turn (it broke every later turn; a test fails without the fix); a speech error hint that named a Worker secret was reworded so the browser bundle stays clean; `@omni/parity` gained key, text, mouse and media-emulation methods.
- Follow-ups kept: subset the fonts to WOFF2 (a lesson loads about 10 MB of fonts once), a real hosted run once the relay is deployed.
- T30 detailed from Kiro's current docs (powers follow the Agent Plugins format with `plugin.json`, `mcp.json` and `skills/`; hooks are `.kiro/hooks/*.json` with `version: "v1"` and PascalCase triggers). Copies of the pages are in the conductor's scratch notes for the T30 agent.

## Conductor, 2026-11-17: accepted T30
- T30 (Sonnet high, 9 min) accepted and merged with no conflicts; four commits. Shared files changed: root `package.json` (`omni:link`), `pnpm-workspace.yaml` (new `kiro/` package `@omni/kiro`) and the lockfile.
- Formats checked against Kiro's docs as of 2026-11-17: powers follow the Agent Plugins format (`plugin.json` with schema 1.0.0 and the required fields, optional `mcp.json` and `skills/`); hooks are `.kiro/hooks/*.json` with `version: "v1"`, PascalCase triggers, `matcher`, and `action.type` command or agent; `Stop` command hooks may carry `confirm`.
- Not documented by Kiro: the field that carries the saved file's path in a file-save event, and the PascalCase names for file-create, file-delete and task triggers. `scripts/hooks/event.ts` reads several candidate names; `PATH_KEYS` is the one line to change. The `File Save` trigger is written `PostFileSave`, as in Kiro's own example.
- Conductor's checks: a clean file passed the guard (exit 0) and a scratch file naming the vendor failed it (exit 1, with the reason); the scene hook passed `examples/json/shapes.json` and exited 1 on a broken scene with the problems on STDERR; the save hooks took about 0.1 s (guard) and 1.4 s (scene check).
- Gates: typecheck, kiro 65, lint, licenses, secret scan and the vendor scan pass.
- Still to do: load the power and fire the hooks in a real Kiro session. That needs Kiro installed on this machine, so it goes to the owner or T36.

## Conductor, 2026-11-17: accepted T23b; fixed the catalog test after T30
- T23b (Sonnet xhigh, 73 min) accepted and merged with no conflicts; six commits, nothing blocked, no real calls.
- Render change read: `trimPath` now compares trim spans in float32 as Skia does, so a write animation ending at 0.9999999999999999 keeps the whole path, and a span thinner than float32 resolves draws nothing instead of the whole path. Render 124 and the example goldens are unchanged.
- Conductor's own UI run against a fresh `dev:fake` (throwaway password, server stopped by PID afterwards): 164 checks, all scenarios passed, axe 0 issues. Viewed the studio canvas with the inspector at 3 s, the phone inspector, an export saved to the library, library playback, the theme gallery and a contrast table.
- Found while merging: `@omni/agent`'s error-catalog test had failed on `build` since T30, which introduced the environment variable `OMNI_BIN_DIR`; the conductor had run only `@omni/kiro`'s tests for T30. Added it to the test's list of environment variables. Lesson: run every package's tests whose checks scan the whole repo (agent's catalog, the secret scan) after any merge.
- Gates: typecheck, studio 126, agent 192, render 124, player 25, examples 68, kiro 65, lint, licenses, secret scan, bundle guard (initial 14.7 KB gzipped) and the vendor scan pass.

## Conductor, 2026-11-17: Ember dropped; T21d planned; accepted T34a
- Owner: drop Muse Ember as the live-lesson model and use the hosted voice platform's own model, whose tokens are in its per-minute price. Checked in the platform's docs: speech recognition, the model and the voice are billed together per minute (launch rate USD 0.035, list 0.07); premium models are billed per token; a fallback reply is billed at the answering model's rate, so fallback stays off. D3 updated; the AI Gateway credit step removed from the owner's list; T21d added (lesson-plan cues fired from trigger phrases in the paced transcript, a `go_to_step` client tool, an optional `llm` in the minting contract, time-based metering, a real English and Arabic run under USD 0.50).
- T34a (Sonnet xhigh, 65 min) accepted and merged with no conflicts; five commits, no real calls.
- Conductor viewed the four frame sheets: the quadratic derivation on chalk, the Arabic angle-sum proof on paper laid out right to left, the swiss kinetic title on variable weight, and the 9:16 playful short with captions above the platform zone. A 3.6 s strip around the quadratic's substitution shows one half-second crossfade frame, then the substituted formula and the roots read cleanly.
- Bugs found by the agent, kept as follow-ups: the CLI does not load `@omni/math` (JSON scenes with math nodes are rejected); `layoutReport` missed a caption box about 10 px outside the safe zone; the brief schema has no effects-only sound format.
- Gates: typecheck, examples 86 (3 skipped by design), agent 192, lint, secret scan and the vendor scan pass. `examples/gallery` is 5.7 MB with the theme stills.

## Conductor, 2026-11-17: accepted T34b; gallery complete
- T34b (Sonnet xhigh, 88 min) accepted and merged with no conflicts; five commits, no real calls. Every batch-B scene has a `scene.json` (theme tokens are read when the scene is built; the grain's frame counter is in the expression language).
- Conductor viewed the four sheets: the newsroom chart with key figures and a highlighted year, the terminal walkthrough with typed commands and a scroll, the blueprint diagram tracing one order with timings, and the noir sound logo.
- Trademark check: a web search found "Vesper Lane" as a shop, a Facebook page and an author's pen name, and a UK company "Vesper Pictures Ltd". The conductor renamed the sound logo's wordmark to "NEURAWAVES" with "PRESENTS", the owner's own name, updated the README and brief, re-recorded its goldens (`OMNI_UPDATE_GALLERY_B=1`) and regenerated its sheet with `omni sheet`. `sproutctl`, the terminal example's invented CLI, matched no product in the same search.
- Conductor fix for T34a's bug: `packages/agent/src/packs.ts` imports layout, math, text and vector, and the scene loaders import it; `@omni/math` and `@omni/vector` are now dependencies of `@omni/agent`. `omni scene print` then wrote `scene.json` for quadratic (62 nodes, 89 anchors) and triangle-ar (49 nodes, 58 anchors); `omni scene check` passes on both, and the JSON quadratic rendered on 2 workers matches the TS scene on 1 worker byte for byte on frames 900 to 902.
- `examples/gallery/README.md` indexes the eight pieces; `examples/README.md` links it. `packages/agent/bin/omni.ts` is committed as executable (pnpm sets the bit on install).
- Performance follow-up for T31 or a pack task: theme grain and scanlines cost about 0.9 s a frame at 1080p on CPU raster; sound-logo took 13 min 45 s for 8 s and encodes to 34.5 MB, and `omni render`'s estimate (67 s) reused a plain scene's speed.
- Gates: typecheck, examples 107 (3 skipped by design), agent 192, scene 51, lint, licenses, secret scan and the vendor scan pass.

## Conductor, 2026-11-17: accepted T21d; real Arabic re-run
- T21d (Sonnet xhigh, 78 min) accepted and merged with no conflicts; four Omni commits, two bridge commits (bridge `main` fast-forwarded to `7d48bc8`; no remote; 56 tests pass).
- Agent's real run (two sessions, 120 s limit, adapter on 127.0.0.1, nothing deployed): English 4 of 4 visuals by phrase and Arabic 3 of 4, 3 `goto_step` calls each, cues about 120 ms after the phrase's chunk, the platform's default model `openai/gpt-6.1-terra-fast` on 8 of 8 replies with fallback off. One agent created on the account, `omni-hosted-platform-120s`. In Arabic the first tool call came 1.4 s before the first word and moved the board early; the agent made the step move wait for the reply to end, checked offline.
- Conductor's real Arabic re-run of the fix (`dev:hosted` with the adapter on loopback, throwaway keys deleted, processes stopped by PID): 5 cue events, all by phrase, the triangle on "مثلث" at 6.0 s; 3 tool calls; delay p50 122 ms, p95 263 ms; 52.5 s; studio ledger USD 0.030334, added to the bridge's cost log by hand because `engine-serve` does not log agent minutes. The screenshot shows the spoken word marked in the transcript and the base drawn on its word.
- Spend for T21d: USD 0.0799 of the 0.50 allowed; the bridge's cost log is USD 0.194 in all. The platform's credit endpoint did not move after the sessions, so the account's billing page is the real check.
- Unverified: that the platform's default model is outside its "premium LLM" add-on; the pricing text implies it, but no page lists the premium models.
- Polish for T36: the step pill mixes "Step 2 of 3:" with the Arabic step name without isolation, so the colon lands at the end; the budget chip did not drop while the call's hold was open.

## Conductor, 2026-11-17: accepted T35a
- T35a (Sonnet high, 17 min) accepted and merged with no conflicts; seven commits, no real calls.
- The agent's fresh-clone run of the README found a real bug: `omni render -o out/x.mp4` crashed with ENOENT when `out/` did not exist. Fixed in `packages/agent/src/render-command.ts` with a test.
- Conductor's fresh clone of `build` after the merge: `pnpm install --frozen-lockfile`, `omni doctor` ready, `omni render examples/gallery/kinetic-title/scene.ts -o out/kinetic-title.mp4 --workers 1` in 11 s to a 16 s 1920x1080 H.264 and AAC file.
- Conductor read the write-up and posts against the repo: the first commit date (2026-11-15 00:07 +01:00), 15 packages, 15 properties, the byte-identical worker renders, parity figures, the Arabic cue figures (with the by-construction caveat and the independent check), the hosted run, the bundle size and the ui-check count all match STATUS and LOG. No speed claim is made against Remotion or HyperFrames. The vendor is not named; the disclosure says a private adapter carried the real-voice measurements.
- Owner edits flagged by the agent: add the repo, studio and video links to the posts; put the studio address and judge sign-in in Devpost's testing instructions once deployed; the write-up is in the first person.
- Gates: typecheck, agent 193, kiro 77 (docs-site and post-length tests included), `pnpm docs:site` (73 pages; the one note is `examples/demo/`, which T35b adds), lint, licenses, secret scan and the vendor scan pass.

## Conductor, 2026-11-17: English voice replaced; accepted T35b; T36 dispatched
- Owner: the English narration voice (the bridge's default house voice `c20ee992…`) sounded Indian-accented; he wants a high-quality neutral native English voice. The conductor steered T35b to stop using it, switched the private bridge's English default to the owner's own designed presenter voice `73f0ca37…` (approved by ear for explainers on 2026-11-15) on the expressive model (bridge commit `19917fc`, 56 tests pass), and made four audition samples (USD 0.0066) for the owner to confirm by ear. Hosted lessons minted from now on use the same default.
- T35b (Sonnet xhigh, 100 min) accepted and merged with no conflicts; four commits. `narrate.ts` now has no default voice and refuses the retired one. The video: 169.4 s, 1080p30, 11.05 MB, -14.1 LUFS integrated, -1.3 dBFS true peak, 38-cue `.srt`; scenes: problem, code, gallery, agent loop, studio, themes, English lesson (three scenes), Arabic lesson (two), Kiro, close. Lesson footage is silent frames from real hosted runs; the narrator explains it.
- Conductor's checks: ffprobe, ebur128, the captions (no vendor, platform or model name), the 16-frame sheet and a full-size frame of the English lesson (the cue chip "write tri · on "triangle" · +121 ms" and the transcript are legible). `out/demo/` (139 MB, gitignored) copied into the main checkout so the video and its footage survive the worktree's removal.
- Spend: T35b USD 0.169 (two hosted lessons 0.047, narration in the old voice 0.066, in the new voice 0.056); the bridge's cost log is USD 0.369 over 117 lines, all parse.
- Not checked by ear (the conductor cannot listen): the voice, the music balance and the duck amount. The owner should listen before submission.
- Gates: typecheck, examples 130 (3 skipped), agent 193, kiro 77, lint, secret scan, docs site and the vendor scan pass.

## Conductor, 2026-11-17: T36 round 1 processed
- T36 round 1 (Sonnet xhigh, 31 min, independent, report only) merged: 0 blocking, 7 should-fix, 7 polish. The judge path from a fresh clone, the studio on `dev:fake`, the Devpost checklist (video 169.4 s, no third-party marks or music, `.kiro/` committed, LICENSE), docs links, scans and the full `pnpm -r test` (4 min 47 s, every package passing) were clean.
- Conductor fixed the doc findings (`673d75b`): F04 (20 commands, not 18), F05 (the two math examples' READMEs now describe their `scene.json`), F07 (the studio canvas plays five example scenes), F09 (193, 116 or 130, 14.8 KB, 2:49), F10 (the quadratic sheet re-made at 30.2 s instead of the mid-crossfade 30.8 s, and looked at), F11 (the disclosure names the demo's synthetic narration and the two real hosted calls), and F14's `homepage` and `repository` fields.
- F03: 18 merge commits carry the owner's personal email. Cause: the conductor's `git merge --no-ff -m` without `-c user.email` uses the global git email. From now on every merge passes the no-reply email on the command line (the T36 merge is the first). Rewriting the 18 commits needs a force push of `build`, so it waits for the owner's decision before the repo goes public.
- A push inside a compound command was blocked by the push-target policy; the conductor ran the checks and commit first and pushed with a plain `git push -q origin build`.
- Next: T36a (studio fixes F01, F06, F14, F13, F02, F08) on Sonnet xhigh, then T35c (video zoom and a re-captured Arabic lesson), then audit round 2.

## Conductor, 2026-11-19: submission prep, history rewrite, going public
- Owner's decisions (2026-11-19): rewrite the personal email in history, no hosting (the repository is the test build), and commit the live take and the narration audio. The repository was made public, then (owner) deleted and re-created private, because GitHub kept serving the pre-rewrite commits from its Activity page; it goes public after the submission. The owner's drafts (Devpost form sheet, posts, blog) are kept outside the repository and were removed from every commit before the new push.
- Rules read from the official page: every entry needs a URL to a functional application; the Testing section accepts a website, a functioning demo or a test build; access must stay free until the Judging Period ends on 2027-01-29. No extra hosting rule for Frankenstein.
- Before going public: every commit was scanned for the vendor's name and for key formats (none), and the judge path ran from a fresh clone (install 2 min, render 8.4 s, check, sheet, inspect, studio smoke).
- Audit F03 closed: the 19 commits authored with the personal address were rewritten to the no-reply address with `git filter-branch --env-filter` on every local branch. All 259 commits keep their trees and messages; every hash changed. The 64 short hashes cited in 13 files were updated to the new commits (hashes of the private bridge were left as they are). Bundles of the old history are kept outside the repository. Removing the drafts from history changed 29 more hashes; the 5 cited ones were updated again. The new private repository received the clean `build` only.
- Committed media: the take in `examples/live-agent/take/` (13 MB) and every narration WAV beside its timings in `examples/{showreel,film,demo}/data/narration/` (18.5 MB). The episode and the showreel now render from the repository; the film still needs the earlier demo's footage frames (`out/demo/footage/`, 144 frames, not committed). The take is excluded from biome formatting so it stays as the run wrote it.

## Conductor, 2026-11-26: Kiro on screen, and the live sample as one story
- Owner, after reading Devpost's judging tips: add a short Kiro proof scene to the film, and make the live sample cohere (the tutor explaining, a viewer interrupting, the display changing to the answer) instead of jumping between unconnected moments.
- Kiro scene: `kiroScene(unit)` in `examples/demo/scenes/s7-kiro.ts` is now a function of its narration unit (`unitOf` in the demo kit). The film uses it with its own 3.8 s line (`f-kiro`, USD 0.0015), 7.6 s on screen right after the agent loop. It lists the real `.kiro/` and `kiro/power-omni/` files and prints the real `omni check` output of the hook. The 5.2 s montage left the film to make room.
- Live sample: the random 8 s excerpt between the explanation and the interruption is gone. Excerpts now start and end on sentence boundaries of the take (`FACTS.sentences`, split at turn changes so an interrupted sentence stays unfinished). The viewer excerpt starts two sentences before the viewer speaks, a narrator line bridges it ("A minute in, it explains the hardware. Then a viewer cuts in.", USD 0.0015), the viewer and the transcript follow, the labelled cut skips the wait, and it runs to the end of the answer's second sentence, where the answer's own picture (the voice wave) starts. A chip in the corner names the episode time of each excerpt (0:06, 1:05, 1:20). The film used to end this excerpt 1.5 s before the recap picked up; it now plays the whole excerpt.
- Result: film 177.8 s (2:58), -14.0 LUFS, showreel 119.8 s. `examples/test/film-story.test.ts` pins the story's shape (sentence boundaries, order, the Kiro cues, under three minutes). 137 examples tests pass.
- Captions: the tutor's words under the narrator's bridge line are left out of the SRT, and the tutor's captions start at a whole sentence.
