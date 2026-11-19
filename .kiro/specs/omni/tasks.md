# Tasks: Omni

**Routing:** `OPUS` means Claude Opus 5.5 and `SONNET` means Claude Sonnet 5.5, each at the effort shown (xhigh or max). Critical or complex work goes to OPUS (decision D8). **From 2026-11-17 (owner, D8's third change):** every task runs on Sonnet 5.5, at xhigh for complex or long work and high for small, well-bounded work, whatever its tag. The tags stay as a record of each task's difficulty.

**Submission path (owner, 2026-11-17):** the tasks the Devpost entry needs go first, in this order: T7c and T15 (in parallel), T15b and T19, T19b and T23, T23b and T30, T34 (two batches), T21d (the hosted engine on the platform's own included model, replacing the custom-model test), T35, then T36 audits. The studio deploy and the repo going public wait for the owner. Every other task waits until this path is done.

**Format:** each task lists its dependencies, the requirements and correctness properties it covers, its deliverables, and "Done when" lines that must all be true. The conductor fills in the full details of each task after M1 just before dispatching it, based on what has been built by then. How to work: `.kiro/steering/agent-loop.md`.

## M0 Foundation
- [x] T0 [conductor] Spec, steering, agent guide, progress board and research notes.

## M1 Engine spine
- [x] T2b [OPUS xhigh] Worker module registration for parallel renders
  - Depends on: T3. Covers: R3.4.
  - Problem: `render(ir, { workers: 2 })` with an in-memory composition fails for text, because worker threads never import `@omni/text`, so its node type and drawer are missing there. Module sources work.
  - Deliverables: a `registerWorkerModule(url)` list (or an equivalent) that every render worker imports before drawing. Packages that register node types or drawers add themselves to it: text, layout and speech now, and math, vector and packs later.
  - Done when: an in-memory composition with text renders with 2 workers to frames identical to a 1-worker render, and a test covers it.
- [ ] T1b [OPUS xhigh] Evaluation caching for static subtrees, plus exported test helpers
  - Added from T9 (conductor, 2026-11-15): the purity guard records a blocked call and throws after the guarded code returns, instead of throwing from inside it, so third-party code that reads the clock (CanvasKit's Lottie loader) cannot leave the WASM heap broken.
  - Depends on: T2. Covers: R1.1, R3.3. Properties: P1, P2.
  - Deliverables: `prepare` detects subtrees whose props are all constant over a frame range (no keyframes, tweens, springs, expressions or drivers active in that range) and reuses their evaluated ops instead of re-evaluating every frame. Props that the layout pass sets count as changing whenever the layout inputs change (a T4 follow-up). Export the property checker and the composition generators from `@omni/core/test-utils`, so other packages stop importing them by relative path.
  - Done when: the reference scene's evaluate time at frame 200 drops from about 5.9 ms toward the 1.1 ms measured without its static dot field. P1 and P2 still pass at 200+ runs, and the golden hashes are unchanged.
  - Also from T18's follow-ups: Omni-language expressions, which are pure and serialized, count as constants when hashing subtrees, and core validation checks image asset references.
- [x] T1 [OPUS max] Tooling and the core time model
  - Depends on: T0. Covers: R1, R2.2, R2.4, R28. Properties: P1, P2 (non-simulation nodes), P6, P11.
  - Deliverables:
    - Workspace: root `package.json` (private, pnpm), `pnpm-workspace.yaml`, `tsconfig.base.json` (strict), `biome.json`, Vitest config capped at 2 workers.
    - Licensing: `LICENSE` (the Apache-2.0 text, fetched from apache.org) and a `scripts/licenses.mjs` that writes `THIRD_PARTY_LICENSES.md` from the lockfile and fails on disallowed licenses.
    - `packages/core`:
      - IR types with a generated JSON Schema; canonical JSON and BLAKE3 subtree hashes; the node-type registry.
      - TS builders (`composition`, `group`, `rect`, `ellipse`, `path`, `image`), keyframes, tweens, the cubic-bezier solver, named easings and closed-form springs.
      - stagger, sequence, loop, hold, nested time remapping and speed ramps.
      - The seeded rng, TS expressions, anchor types with resolution hooks, and `evaluate(ir, t)` returning a FrameState for the built-in node types.
      - The purity guard.
    - `docs/agents/INDEX.md` and `docs/agents/core.md`, plus `packages/core/README.md`.
  - Done when:
    - `pnpm install`, `pnpm -r typecheck`, `pnpm -r test` and `pnpm lint` all pass.
    - Each property runs at least 200 cases.
    - The license script passes.
    - Committed on `build`.

- [x] T2 [OPUS max] Node renderer and encoder
  - Depends on: T1. Covers: R3.1, R3.3, R3.4, R4.1, R4.2, R4.4. Properties: P1 (byte level).
  - Deliverables:
    - `packages/render`:
      - CanvasKit loading in Node, the backend interface, and the Node raster backend.
      - The draw-list executor: matrices, clips, `saveLayer` with opacity and blend modes, fills, strokes with dash and trim, gradients and images.
      - SHA-256 frame hashes and layer caching.
      - The ffmpeg encoder: a raw RGBA pipe; libx264, h264_nvenc and hevc_nvenc with detection, trial and fallback; VP9 with alpha, ProRes, GIF and PNG sequences; audio mux from a WAV input.
      - Parallel chunk rendering with `worker_threads` and concat joins.
      - Format presets.
    - `packages/agent` with a minimal `omni render <module.ts> -o <file>`.
    - The reference scene `examples/spine/shapes.ts`: 10 s at 1080p30 with shapes, springs, staggered motion, a gradient and an image.
  - Done when:
    - The reference scene renders to MP4 with libx264, and with NVENC or a recorded NVENC failure followed by fallback.
    - Two renders give identical frame hashes, and a golden-hash test passes.
    - ms per frame, fps and peak RSS for 1 and 2 workers are in the log.

- [x] T3 [OPUS max] Text and fonts
  - Depends on: T2. Covers: R5, R16.1 (missing glyphs). Properties: P12.
  - Deliverables:
    - `packages/text`:
      - A curated set of OFL fonts committed under `packages/text/fonts/` with their license files, a `manifest.json` holding SHA-256 hashes, and a verify script. The set covers sans, serif, mono, Arabic naskh and kufi, handwritten and math, plus Noto fallbacks.
      - A paragraph wrapper over CanvasKit; style tokens.
      - Kinetic units (grapheme, word, line) taken from shaped lines; a cluster-safe mask reveal; auto-fit; text on a path; animatable variable axes; missing-glyph detection.
    - The reference scene `examples/spine/type.ts`, with English and Arabic kinetic text and one mixed-direction line.
  - Done when:
    - Arabic renders joined and in the right order: crops of its frames match headless Chromium rendering the same text and font with SSIM ≥ 0.98, or, until T5 lands, a frame sheet reviewed and logged.
    - The P12 test passes and golden hashes are stable.

- [x] T4 [OPUS xhigh] Layout
  - Depends on: T3. Covers: R6. Properties: P7.
  - Deliverables: `packages/layout` with Yoga containers, relations compiled to kiwi.js constraints, format safe zones, the collision pass, layout caching, and the reference scene `examples/spine/layout.ts` (a title, body and chart placeholder, laid out by relations in 9:16 and 16:9).
  - Done when: P7 passes, both formats render with no overlap reported, and timings are logged.

- [x] T5 [OPUS xhigh] Browser backend and player
  - Depends on: T2, and T3 for the text scenes. Covers: R3.1, R3.2, R4.3.
  - Deliverables:
    - The WebGL and CPU-raster browser backends.
    - `@omni/player` inside `packages/render`, with play, pause, seek, scrub and loop, plus an audio clock hook.
    - A parity harness that runs one headless Chromium at a time and compares frames by SSIM.
    - MP4 export through WebCodecs and Mediabunny.
    - Browser entries for render's draw code and for `@omni/text` (a fetch-based font source), and a browser run of `@omni/audio`'s worklet processor that matches the offline mix bit for bit.
    - The SSIM utility (`packages/text/test/ssim.ts`) and the DevTools client (`packages/text/scripts/cdp.ts`) move into a shared parity harness.
  - Done when: SSIM between Node and browser is logged for every reference scene, the target in R3.2 is either met or adjusted with evidence, and a browser export plays in ffprobe with the right frame count.

## M2 Media, audio and speech
- [x] T6b [OPUS xhigh] Limiter overshoot and worklet test scope
  - Depends on: T6. Covers: R13.4. Properties: P9.
  - Problem: P9's true-peak property fails with `OMNI_FC_SEED=1703477594`. The counterexample is a full-scale sine at 288.9 Hz plus a square at 1023.6 Hz, with the ceiling at 0 dBTP, a 5 ms release, and 32 ms of audio. The limiter's output goes over the ceiling after 4x oversampling. The conductor reproduced it on `build`.
  - Deliverables: fix the limiter so the true-peak ceiling holds for every input, keeping the output bit-identical where it was already under the ceiling, or recording and justifying any change to the golden mix hash. Also make the worklet test's fake scope leave out the globals a real AudioWorkletGlobalScope lacks, such as `TextEncoder`, so tests catch what T5 found only in a browser.
  - Done when: that seed and path pass, P9 passes at 2,000 runs with fresh seeds, and the worklet bit-identity test still passes.
- [x] T6 [OPUS max] Audio engine
  - Depends on: T2. Covers: R13. Properties: P9.
  - Deliverables:
    - `packages/audio` (`@omni/audio`): the AudioGraph types and schema for `Composition.audio`, and a TypeScript DSP (Float32, 48 kHz, 128-sample blocks) that runs unchanged in Node and in an AudioWorklet.
    - Graph nodes: clip, synth and voice sources (voice clips with word timings arrive in T7); gain; pan; biquad EQ (low-pass, high-pass, band-pass, peaking, shelves); a compressor; a true-peak limiter with 4x oversampling; convolution reverb with a seeded generated impulse response; delay; an envelope follower that drives sidechain ducking; fades; and parameter automation from core props.
    - Synth: polyBLEP oscillators, seeded white, pink and brown noise, ADSR envelopes, filter sweeps and FM. Presets are JSON recipes for whoosh, swoosh, pop, click, tick, riser, impact, chime, typing, success, error and notification. A palette structure lets themes (T15) pick presets.
    - Loudness: ITU-R BS.1770-4 K-weighting, momentary, short-term and gated integrated loudness, true peak, and normalization to a target. Platform targets go in a table where each row cites its source, or is marked unverified.
    - Beats: spectral-flux onsets (STFT 2048/512, Hann) with an adaptive threshold, tempo from the autocorrelation of the onset envelope, and dynamic-programming beat tracking. Beats are exposed as core anchors of kind `beat`.
    - Offline mix of the whole graph to a WAV (16-bit, 24-bit or float32). `omni render` muxes the composition's audio through the WAV input that T2 built.
    - An AudioWorklet processor module that wraps the same DSP. Browser verification waits for T5's harness, so list it as a follow-up.
    - Reference scene `examples/spine/sound.ts`: 10 s with a synthesized music bed, sound effects on beat anchors, and a synthesized voice-like line that ducks the music.
  - Done when:
    - The P9 tests pass at 200+ runs, under the purity guard.
    - On three test signals, integrated loudness agrees with ffmpeg's `ebur128` filter within 0.5 LU.
    - The reference scene renders to MP4 with a 48 kHz stereo audio stream that ffprobe confirms.
    - DSP speed (times realtime) is logged.
- [x] T7 [OPUS max] Speech, anchors and captions
  - Depends on: T3, T6. Covers: R14, R26.3. Properties: P3, P4, P5, P8, P15.
  - Deliverables:
    - `packages/speech` (`@omni/speech`): the cue-script grammar from design section 14, as a hand-written parser. It produces an AST, prints it back without loss, and reports positioned errors.
    - Token normalization for English, French and Arabic, Needleman-Wunsch alignment of narration tokens to provider words, and resolution of each cue to core `word` anchors (next word, `@end`, offsets, `~` spans).
    - The provider interface: `synthesize`, `stream` (meta, audio and words events) and `transcribe`.
      - The Neurawaves adapter follows the contract in the Neurawaves repo (read it with `git -C /home/hassenhamdi/Neurawaves-project show dev-keys:docs/contracts/developer-api.md` and `...:docs/contracts/tts-api.md`). Its base URL is configurable, the key comes from `NEURAWAVES_API_KEY` and is never logged, and audio is decoded with ffmpeg in Node.
      - A fake provider makes deterministic speech-like audio with T6's formant synth and exact word timings, plus a no-timings mode that tests the transcription fallback.
    - Integration with `@omni/audio`'s voice clips, so word timings become anchors in the composition.
    - Re-voicing with an injectable translator: the model-backed one arrives in T20, and tests use a fake that keeps cues. A validator rejects any change to the cue set or order (P5).
    - Captions: balanced line breaking, at most 2 lines, 32 characters per line for 9:16 and 42 for 16:9, each caption shown 0.8 to 6 s, right-to-left aware. Output as SRT, VTT and ASS, and as a `captions` node drawn by `@omni/text` with styles that include a word-by-word highlight.
    - A content word-list guard on spoken text (`OMNI_SPEECH_BLOCKED_TEXT`), as a floor, not a classifier.
    - `omni voice <script> -o <wav>` and `omni captions <script> -o <srt|vtt|ass>`, kept minimal; T19 polishes them.
    - Reference scene `examples/spine/narration.ts`: a 12 s narrated explainer with the fake provider, where shapes appear on their words and burned-in captions follow. A second render re-voices it in Arabic through the fake translator, and the captions run right to left.
  - Done when:
    - P3, P4, P5, P8 and P15 pass at 200+ runs.
    - Both renders have audio that ffprobe confirms, and cue error against the fake provider's word starts is 0 ms.
    - Golden hashes are committed, and the docs are written.
- [x] T7a [OPUS xhigh] Interim voice bridge and the provider-module hook (D2 interim)
  - Depends on: T7. Covers: R14, R26.1.
  - Public repo (provider-neutral, never naming the bridge's vendor):
    - `@omni/speech` gains `loadProvider(spec)`, which accepts `fake`, `neurawaves` or `module:<absolute path>`.
    - `omni voice` and `omni captions` take `--provider module:<path>`, and `OMNI_VOICE_PROVIDER` sets the default.
    - A module provider must implement the existing provider interface. A contract test runs against any module.
  - Private bridge, a local git repo that is never pushed: `/home/hassenhamdi/.kiro/crew/workspace/omni-voice-bridge`. Its own README holds the vendor-specific details. This repo never names the vendor.
    - It implements the provider interface over the upstream voice vendor's API: streaming speech with word timings, transcription, and the voice list.
    - Request formats, pinned model ids and server-sent event parsing are ported from the owner's own Neurawaves provider code. The conductor's brief names the files. Agents must not read `.dev.vars`.
    - The key comes from `VOICE_BRIDGE_KEY` in the environment, or from `~/.config/omni/voice-bridge.env`, which the owner writes and agents never open.
    - Cost log, with no spend cap (the owner asked to ignore caps): append each call's estimated cost, reason, model and size to `omni-voice-bridge/spend.jsonl`, and print a running total per command.
    - Default voices are the Neurawaves house voices or featured fictional voices for English, French and Arabic, never a real person's clone.
  - Done when:
    - The contract tests pass for the fake and for the bridge in mock mode.
    - With the owner's key present, one short English line and one short Arabic line synthesize, with word timings, for under $0.05 in total, each logged.
    - `git grep` finds the vendor's name nowhere in the public repo.
- [x] T7b [OPUS xhigh] Real-voice verification, through the interim bridge (T7a) until the Neurawaves keys are deployed
  - Result (2026-11-15): measured against an onset clock; English p95 53 ms, Arabic p95 1,669 ms from six words after digits or sentence ends. Target missed; T7c follows.
  - Depends on: T7a and the owner's key. Covers: R14.2, R14.3.
  - Deliverables:
    - Run the narration scene through the real Neurawaves API.
    - Record how its word timings spell numbers, measure the MP3 decoder delay, and confirm that voice directions are honored.
    - Commit recorded fixtures with no secrets.
    - Adjust normalization and alignment where the real output differs.
  - Done when: cue error against real word timings is measured and logged (target at most 50 ms at p95), and the fixtures replay in tests.
- [ ] T8 [OPUS xhigh] Media decoding and editing operations. Covers R12. Depends on T2 and T6.
- [x] T7c [SONNET xhigh] Cue timing that holds against real voices. Depends on T7b. Covers R14.2, R14.3.
  - Result (2026-11-17): English p95 16 ms and Arabic p95 13 ms against the onset clock, checked by the conductor against ffmpeg's silencedetect. Deliverable 5 moved to the Neurawaves repo: Omni's adapter never sees alignment snapshots.
  - Deliverables, in this order, one commit each:
    1. Move the onset detector from `packages/speech/test/onsets.ts` into the library (browser-safe, pure PCM in, onset times out) and keep its tests.
    2. `narrate(..., { snapToOnsets: { maxShiftMs } })`: when a word's provider start and the nearest onset disagree by more than a bound, move the start to the onset. Off by default; the reference narration scene turns it on. Deterministic for the same audio.
    3. Arabic-script numbers written as words before synthesis (Western and Arabic-Indic digits, decimals, percent, dates and times as T7b's table lists), with the display text and captions unchanged and word ids mapped back to the written tokens.
    4. The MP3 priming trim from `packages/speech/node/ffmpeg-decode.ts` applied on the browser decode path (`packages/player/src/audio-assets.ts` and the live audio loader), shared as one pure function.
    5. The bridge's final-timing fix (keep each chunk's last alignment snapshot) in `packages/speech/node/neurawaves.ts`.
  - Done when: the recorded fixtures replay with cue error at most 50 ms at p95 in English and Arabic against the onset clock; the fake provider's results are unchanged; the golden hashes are unchanged unless the entry explains each change. Real calls go only through the private bridge, within a USD 0.30 budget, and only to record new Arabic fixtures with numbers.
- [x] T9 [OPUS xhigh] Vector graphics, morphing, SVG, Lottie, effects, masks and the raw draw node
  - Depends on: T2, T5. Covers: R7, R2.1 (masks, mattes, adjustment layers).
  - Deliverables:
    - `packages/vector` (`@omni/vector`) with these parts:
      - Path booleans via CanvasKit `Path.op`.
      - A path morph between arbitrary paths (split or merge subpaths, arc-length resampling, rotation to minimize distance), usable as `morph(fromD, toD, options)` and as the interpolator for `path.d` keyframes.
      - SVG import (paths, groups, transforms, gradients and basic styles into nodes).
      - A `lottie` node played through Skottie and seeked by frame.
      - An effect registry of SkSL runtime effects with uniforms bound to props: grain, vignette, blur, glow, LUT color grade from `.cube` files, and chroma key.
      - Transitions between two subtrees: wipe, push, zoom, crossfade and shape reveal.
      - Alpha and luma masks and track mattes, inverted too, plus adjustment layers.
    - The inline raw `draw` node: `draw({ id, bounds, deps, paint: (canvas, ctx) => ... })`. `paint` gets the CanvasKit canvas and the frame context, runs under the purity guard, and is cached by its declared `deps`.
    - Reference scene `examples/spine/vector.ts`:
      - a morph between two logo shapes, an imported SVG and a Lottie clip (both generated by a committed script, with no third-party assets);
      - grain and vignette, a mask reveal and a transition;
      - an inline draw node with a runtime shader.
  - Done when:
    - Morph endpoints are exact (progress 0 and 1 draw the source paths byte for byte).
    - P1 holds for every new node type.
    - The reference scene has golden hashes. The browser CPU raster backend matches Node byte for byte, and WebGL SSIM is at least 0.998 through the parity harness.
    - The docs are written.

## M3 Packs and themes
- [x] T10 [OPUS max] Math pack. Covers R8. Depends on T3, T4 and T9.
  - Deliverables:
    - `packages/math` (`@omni/math`), registered as a worker module (T2b):
      - a `tex` node: MathJax 4 (Apache-2.0) renders TeX to SVG in Node and in browsers, the glyph paths become CanvasKit paths cached by TeX hash, and terms are named through `\cssId{...}` or an `{{id: ...}}` shorthand;
      - `morphTex(from, to)`: terms match by id, then by LCS over glyph sequences; matched groups morph (T9's `morph`) or move, the rest fade or scale;
      - geometry as a construction graph: points, lines, segments, rays, circles, arcs, polygons, angles with arcs and marks, intersections, perpendiculars, parallels, midpoints and tangents, with dependents re-evaluated when animated parameters change, and labels placed at the candidate position with the least overlap;
      - plots: axes, grids, number lines, function and parametric plots with adaptive sampling and discontinuity detection, implicit curves by marching squares, vector fields, with draw-on animation.
    - JSON scene support: the new node types appear in `@omni/scene`'s schema through the registry.
    - Reference scene `examples/spine/math.ts`: the quadratic formula derived step by step with term morphs, a construction of the triangle area proof with labels, a function plot with a moving tangent, and an implicit curve. Golden hashes.
    - `docs/agents/math.md`, an INDEX line, `OMNI_MATH_*` codes.
  - Done when:
    - Same-id terms morph and the rest fade, tested on at least three equation pairs.
    - Construction dependents follow an animated point, deterministically (P1 at 200+ runs for every new node type).
    - A label-overlap test passes on a dense construction.
    - Plot sampling finds the discontinuities of tan(x) and 1/x without drawing a vertical line through them.
    - Browser CPU raster matches Node byte for byte and WebGL SSIM is at least 0.998 on the math scene, through the parity harness.
    - The rendered scene, viewed as a frame sheet, reads correctly. The TeX output is checked against MathJax's own SVG for 20 expressions.
- [ ] T11 [SONNET xhigh] Physics pack. Covers R9; property P2. Depends on T1 and T9.
- [ ] T12 [SONNET xhigh] Code pack. Covers R10.1. Depends on T3 and T9.
- [ ] T13 [SONNET xhigh] Data pack. Covers R10.2. Depends on T4 and T9.
- [ ] T14 [SONNET xhigh] Diagram, UI, kinetic and formats packs. Covers R10.3 to R10.5. Depends on T4 and T9.
- [x] T15 [SONNET xhigh] Themes: schema, ten built-ins, contrast checks and pack wiring. Covers R11.1, R11.2, R11.4 and R11.5. Depends on T3, T6, T9 and T10.
  - Result (2026-11-17): `@omni/themes` with ten built-ins, all passing AA (lowest body ratio 5.39); text, captions, math and vector shapes read the active theme; no existing golden changed; gallery stills in `examples/gallery/themes/`.
  - Deliverables, in this order, one commit each:
    1. `packages/themes` (`@omni/themes`): the token schema from design section 18 as TS types plus a generated JSON Schema (as core's is), a validator that collects every error with a path, an `OMNI_THEME_*` code and a fix hint, and `defineTheme`.
    2. Contrast checks: WCAG 2.x ratios for every text-on-background role pair (AA: 4.5 for body, 3 for large text), a report of failures, and `repairContrast` that moves OKLCH lightness only until each pair passes.
    3. Resolution: theme tokens, then pack defaults, then node overrides. A composition's `theme: { id }` (already in core's IR) resolves to tokens handed to `ctx.theme`, and a registry lets other packages look tokens up. `toCssVariables(theme)` for the studio UI (T23).
    4. Ten built-ins: terminal, clay, swiss, blueprint, chalk, noir, newsroom, playful, scientific and paper. Fonts only from `@omni/text`'s bundled OFL families; sound palettes from `@omni/audio`'s presets; a caption style each. Each one distinct and passing its own contrast check.
    5. Pack wiring: text, captions, math and vector defaults read the active theme, so the same scene renders in any theme. Node props still win.
    6. JSON scenes accept `theme` through `@omni/scene`'s schema.
    7. Gallery: `examples/spine/themes.ts`, one short scene (title, body, a formula, a shape, a caption) rendered under each theme; one PNG still per theme committed under `examples/gallery/themes/`, kept small. Golden hashes for the scene under two themes.
    8. `docs/agents/themes.md` and an INDEX line.
  - Done when: all ten built-ins validate and pass AA; a property test shows `repairContrast` always ends at a passing theme and changes only lightness; existing scenes with no theme render byte-identical to their golden hashes; the gallery stills, viewed as a frame sheet, look distinct and read correctly.
- [x] T15b [SONNET high] Theme generator, as a library in `@omni/themes` (the `omni theme new` command lands in T19b). Covers R11.3. Depends on T15 and T20. From a brief: a model fills the schema through `@omni/llm` structured output, then the validator and `repairContrast` fix it. From a reference image: a vision model describes palette, type and motion, which map to tokens. Also an inline theme in the IR (`theme: { id, tokens }`) so generated themes render in parallel workers (T15 follow-up). Done when both paths produce valid AA themes against the scripted fake provider, with no real calls in tests, and a generated inline theme renders identically with 1 and 2 workers.
- [ ] T16 [OPUS xhigh] 3D and web layers, plus the HyperFrames composition adapter. Covers R10.6 and R10.7. Depends on T5.

## M4 Agent surface and quality
- [ ] T17 [OPUS max] Quality checks, frame sheets, cliché lint and model review. Covers R16. Depends on T3 through T9.
- [x] T18 [OPUS max] Declarative scenes and the safe expression language
  - Depends on: T1, T4. Covers: R18. Properties: P11, plus expression round trips and sandboxing.
  - Deliverables:
    - `packages/scene` (`@omni/scene`): a JSON scene format that mirrors the TS builders one to one. It covers every registered node type (built-ins, text, layout containers and relations), the audio graph, anchors and cue-script references.
    - A JSON Schema generated from the TS types, as core's is.
    - A JSON-to-IR compiler and an IR-to-JSON printer. Errors are all collected (never stopping at the first), each with its JSON path, an `OMNI_SCENE_*` code and a fix hint.
    - The expression language from design section 13: a Pratt parser, a printer and an interpreter with whitelisted functions only. It has no host property access and no `eval`. It connects through the core expression hook that T1 left for T18.
    - `omni render scene.json` and `omni scene check scene.json` in the CLI.
  - Done when:
    - JSON versions of `examples/spine/shapes.ts` and `examples/spine/layout.ts` render frames byte-identical to the TS versions, checked against the same golden hashes.
    - P11 passes at 200+ runs.
    - A fast-check fuzz of random expressions shows parse(print(x)) equals x, deterministic evaluation under the purity guard, and no reach to globals or prototypes.
    - The schema is committed, and `docs/agents/scene.md` has worked examples.
- [x] T19 [SONNET xhigh] Agent surface, core: the CLI framework, MCP server, docs index, error catalog and scaffolds. Covers R17.1 (in part), R17.2, R17.3, R17.4 and R17.8. Depends on T7, T15 and T18. Design section 17.
  - Result (2026-11-17): 18 commands with `--json` and `--help`, the ten-tool MCP server on stdio (paths confined to the project, `omni_voice` needs `confirm: true`), `omni new` for seven kinds, the error-catalog test.
  - Deliverables, in this order, one commit each:
    1. A small command framework in `@omni/agent`: subcommands, typed flags, `--help` per command, `--json` on every command, exit codes, and errors printed with their `OMNI_*` code and fix hint. Existing commands (`render`, `scene check`, `voice`, `captions`, `presets`) move onto it with unchanged behavior and tests.
    2. New commands on what exists today: `init` (a starter project that renders), `docs [topic]` (prints INDEX or one topic page), `check <scene>` (compile, validation, theme contrast and missing glyphs, collected), `stills <scene> --at <t,...>`, `sheet <video|scene>` (frame sheet PNG), `inspect <scene> --at <t>` (scene tree with resolved values as text), `why <scene> <id> --at <t>` (position, layout relation, visibility and opacity chain), `scene print <scene.ts>` (IR to JSON scene), `theme list|show|check`, and `doctor` (ffmpeg, encoders, CanvasKit, fonts, Node version, browser for parity).
    3. `omni new <kind> <name>` for node type, effect, transition, check, theme, sound preset and pack: writes `index.ts`, `README.md` and a passing test into the matching registry.
    4. The MCP server (`@omni/mcp` or `omni mcp`), stdio, on the official MCP TypeScript SDK (MIT), with exactly the ten tools of design section 17. `omni_exec` runs a JSON scene, or a TS scene in a worker thread with a time and memory limit, and returns compile errors and a check summary. `omni_docs` returns INDEX by default and one topic on request.
    5. Docs: `docs/agents/INDEX.md` at most 60 lines; topic pages under about 150 lines; `docs/agents/errors.md` as the error catalog, with a test that every `OMNI_*` code thrown in the repo has an entry with a fix; `docs/agents/cli.md` and `docs/agents/mcp.md`.
  - Not in T19: `edit` (T8), `record` (T24), `publish` (T27), `bench` (T31), `eval` (T32); those tasks add their own commands. Brief, storyboard, cost preview and caching are T19b.
  - Done when: every command has a test, including `--json` output; an MCP client test lists the ten tools and calls `omni_docs`, `omni_exec` (a valid and a broken scene) and `omni_inspect` over stdio; `omni new` output for every kind passes its own test; `omni init` then `omni render` works in a temp folder; the error-catalog test passes.
- [x] T19b [SONNET xhigh] Agent surface, pipeline. Covers R17.1 (rest), R17.5 to R17.7. Depends on T19, T15b and T20.
  - Result (2026-11-17): brief, storyboard, cost preview with `--yes` above USD 0.50 or 10 render minutes, disk caches for speech and rendered chunks (a hit is byte-identical), `omni theme new`, TypeDoc API reference in `docs/api/`.
  - Deliverables, in this order, one commit each:
    1. The brief schema (`@omni/agent`, TS types plus a generated JSON Schema): role, objective, format, story, art direction, motion language, banned clichés, technical constraints and the QA loop (design section 17, research notes). `omni brief init` writes a template; `omni brief check <brief>` lists every missing or thin layer with a fix hint.
    2. `omni storyboard <brief> -o storyboard.json` through `@omni/llm` structured output: scenes with intent, duration, anchors and assets, validated. When the brief names no theme, it proposes three built-in themes with one-line reasons. `omni stills --storyboard` draws one key frame per scene that names a scene module.
    3. Cost preview: before any paid or heavy step (`voice`, `storyboard`, `theme new`, `render` longer than a threshold), print the estimate (speech characters and price, model tokens and price from `@omni/llm`'s table, render time from frames and a measured fps) and require `--yes` above a configurable threshold. The MCP tools take the same estimate and need `confirm: true` above it.
    4. Content-hash caches on disk under `.omni/cache/`, with `omni cache info|clear`: speech results (keyed by provider, voice, model, text and options) and rendered chunks (keyed by the composition hash, frame range and encoder settings). Shaped text and math paths get a disk layer only where the package already exposes a cache seam; otherwise record it under Follow-ups. A cache hit must give byte-identical output to a miss.
    5. `omni theme new --brief "..."` and `--image <file>` on `@omni/themes/generate`, writing a theme module that `omni theme check` passes.
    6. The API reference generated from TSDoc into `docs/api/` with an MIT or Apache tool, opened only on request (`omni docs api <package>`).
  - Done when: every new command has a test with `--json`; the storyboard and theme commands run against the scripted fake model with no real calls; a test shows a render cache hit is byte-identical to a fresh render; the cost preview refuses above the threshold without `--yes`; the error-catalog test passes.
- [x] T20 [SONNET xhigh] Model adapters
  - Depends on: T1, T7. Covers: R19, and the model-backed translator from R14.4.
  - Deliverables:
    - `packages/llm` (`@omni/llm`), runtime-agnostic, using only `fetch` and Web Streams: `stream(request)`, which yields text deltas, tool-call deltas, usage and a finish reason, and `complete(request)`. Requests carry messages or input, tools, a JSON schema, reasoning effort (`minimal` to `max`) and media parts (image, audio, video).
    - Providers:
      - Cloudflare Workers AI through the binding, with a gateway id (Chat Completions and Responses formats);
      - Cloudflare REST, with the account and token from env;
      - OpenRouter, Meta's Model API (Responses), Anthropic (Messages), and any OpenAI-compatible endpoint, local servers included;
      - a scripted fake.
    - Capability flags per provider and model: vision, audio, video, tools, JSON schema, effort values.
    - Normalized tool calls, and structured output with validation and one repair retry.
    - A price table that cites a source for each row (Muse Ember: $0.10 in, $0.004 cached, $0.50 out per million tokens) and a cost on every result.
    - `createChatCompletionsHandler(provider, hooks)`: a fetch handler that serves an OpenAI-compatible streaming `/chat/completions` from any provider. Hooks can add context before the call and filter streamed text after it, which T21b's hosted agent engine uses to cut out cues.
    - A model-backed translator for `@omni/speech`'s re-voicing that passes T7's cue validator.
  - Done when:
    - Every provider passes the same adapter contract suite against local mock servers, with no real network calls in tests, and keys never logged.
    - The chat-completions handler streams correctly through an OpenAI SDK-shaped client test, and its hooks run.
    - The translator round-trips a cue script, English to Arabic, through the fake provider with cues intact.
    - A real call is made only if credentials exist in env. Otherwise it is marked blocked.

## M5 Live mode
- [x] T21 [OPUS max] Live runtime with the Omni engine. Covers R15.1 to R15.7. Depends on T5, T7, T18 and T20. Includes audio output in `@omni/player` and a fetch-based audio asset loader, both T5 follow-ups. Defines the engine interface that T21b implements.
  - Deliverables:
    - `packages/live` (`@omni/live`), browser-first: a `LiveEngine` interface (start, send text, interrupt, dispose; events for transcript, cue, state and metrics) that T21b's hosted engine also implements, and `omniEngine`, which runs Omni's own cascade.
    - A streaming cue-script parser that is safe in the browser (split out of `@omni/speech` if needed), emitting one unit per sentence with its cues.
    - Speech requested per sentence with at least two sentences of look-ahead, through a fetch-based speech and transcription client with a configurable endpoint. The model is called through `@omni/llm`.
    - An audio-clock scheduler: buffers scheduled on the AudioContext, anchors resolved from word timings, IR mutations applied at their anchor times, and `@omni/player` drawing `evaluate(t)` from the audio clock.
    - Readiness (prepare on parse, wait up to 600 ms, then hold at the sentence boundary), barge-in (pluggable VAD, with an `onnxruntime-web` Silero adapter; gain to 0 over 80 ms; the model receives `{ interruptedAt, sceneSummary }`), drivers with smoothing, the model prompt card, per-turn metrics, and recording to a Composition.
    - Audio output and a fetch-based audio asset loader in `@omni/player`.
    - A browser demo in `examples/live/` that runs on a scripted fake model and fake speech, plus a mode for real providers when they are configured.
  - Done when:
    - Deterministic tests with a fake model, fake speech and a fake clock cover look-ahead, cue firing, a late asset holding the narration, and barge-in.
    - A headless browser run of the demo measures time to first audio and cue error on the real AudioContext clock (cue error at most 50 ms at p95), and barge-in fades within 100 ms.
    - A recorded session compiles to a Composition that `omni render` renders.
    - The docs are written, and the vendor scan is empty.
- [x] T21b [OPUS max] Hosted agent engine (design 15b). Covers R15.7 to R15.9. Depends on T21 and T22.
  - The OpenAI-compatible chat-completions route in the studio Worker, backed by Ember, which adds scene context and snapshots, cuts out cues, and publishes them to the session's Durable Object.
  - Client tools for canvas actions and state.
  - The browser engine: `livekit-client` plus Omni's own implementation of the documented protocol, with cue firing from paced transcripts and cancellation on interruption.
  - Session minting with the vendor base URL and key from Worker secrets.
  - Conductor detail (2026-11-15): the public repo defines a generic minting contract, `docs/contracts/hosted-engine.md`. The studio sends `POST {AGENT_ENGINE_URL}/v1/sessions` with the bearer `AGENT_ENGINE_KEY` and `{ llm: { baseUrl, apiKey, extraBody }, tools, language, voice, instructions }`, and gets back `{ id, url, token, expiresAt }`. A private adapter (T21c, in the voice bridge) turns that into the vendor's own API. The platform authenticates to the chat route with a random per-session key minted by the studio, and the chat route checks it, meters the session's user and refuses once the budget is spent. Cues are cut out with their character offsets in the spoken text and published to the Durable Object; the browser receives them over the session WebSocket.
  - Done when:
    - A recorded fixture test covers cue firing, interruption and client tools. The fixture is a scripted transcript stream on a fake LiveKit room, playback-paced, with an interruption mid-segment.
    - A mock platform test covers the minting contract, the chat route's per-session auth, metering, cue stripping split across chunks, and publishing.
    - With the owner's key, a live session in English and one in Arabic each run end to end (blocked until the bridge's key file exists and T21c is done).
    - Transcript-pacing cue error, Ember's time to first token at `minimal` effort, and the per-minute cost are measured and logged (the fixture's pacing error now, the real numbers with the key).
    - The vendor's name appears nowhere in the repo or the browser bundle.
- [x] T21c [private, OPUS xhigh] Hosted engine adapter in the voice bridge (outside the public repo). Implements the minting contract against the vendor's documented agent API and is deployable as a small private Worker or local server. Depends on T21b. Done when its tests pass against a mock, and with the owner's key a session mints and the platform reaches the studio's chat route.
- [x] T21d [SONNET xhigh] Hosted engine on the platform's own included model (owner, 2026-11-17: drop the custom-LLM test; use the hosted platform's own LLM, whose tokens are in the per-minute price). Depends on T21b, T21c and T23. Covers R15.7 to R15.9.
  - Why the design changes: with the platform's model, no Omni route sees the reply text, so inline cue markup cannot be cut out before it is spoken. Visuals come from the lesson plan instead: each step lists its visuals with trigger phrases, the model moves between steps with a client tool, and the browser fires each visual when the paced transcript reaches its phrase.
  - Deliverables, in this order, one commit each:
    1. Contract: `llm` becomes optional in `docs/contracts/hosted-engine.md`. Without it the adapter uses the platform's own default model with model fallback off, so no token-billed model can answer. The custom-endpoint path stays and is chosen by `STUDIO_HOSTED_MODEL=platform|custom` (default `platform`).
    2. Keyword cues in `@omni/live`'s hosted engine: lesson steps carry visuals with trigger phrases in English and Arabic; a visual fires once, in order, when the paced agent transcript reaches its phrase (normalized with `@omni/speech`'s normalizer, Arabic diacritics and digits included); visuals left at the end of a step show when the step ends, so the board is always complete; a `go_to_step` client tool moves between steps. Property tests: never before the phrase is spoken, each once, in order, complete at step end.
    3. Studio: the lesson boards in `apps/studio/browser` get trigger phrases in both languages; the system prompt carries the lesson plan; platform-model sessions are metered by time (reserve the session's maximum duration at the per-minute rate when it starts, settle by the real duration when it ends), so the D7 cap still holds. Ember is dropped (D3): the hosted engine is the default and only choice on the live page unless the studio has a model configured for Omni's own engine (`STUDIO_MODELS`), in which case both show; `/api/llm` refuses with a clear error when no model is configured.
    4. Private adapter (the voice bridge, never pushed): a second agent for the platform-model mode with no custom endpoint, fallback off, client tools, and per-session overrides for the system prompt, language and voice; `max_duration_seconds` set from the session's limit.
    5. A local real run: the adapter on 127.0.0.1, the studio in a new `dev:hosted` mode (fake Omni engine, real hosted adapter), one headless browser with a fake microphone that joins the room and asks by typed input. One English and one Arabic lesson of at most 2 minutes each. Record the transcript, tool calls, cue firings and their delay after the spoken phrase, then read the session detail to confirm which model answered and the cost.
  - Done when: the tests pass; both real lessons fire at least three visuals from phrases and at least one `go_to_step`; the session detail shows the platform's included model answered every reply; real spend stays under USD 0.50 and is logged; the vendor scan is clean.
- [x] T22 [OPUS max] Studio server on Cloudflare: auth, budget ledger, model and voice proxies, and the bundle guard. Covers R22.2, R22.3 and R26; property P10. Depends on T20 and T21.
  - Deliverables:
    - `apps/studio` (`@omni/studio`), a Worker with a small router of its own. Wrangler config with bindings: D1 (users, sessions, login attempts, budget ledger, render metadata), R2 (renders), a Durable Object per live session, Workers AI with an AI Gateway id, and secrets for the Neurawaves key and the hosted engine's base URL and key. Nothing is created in a Cloudflare account and nothing is deployed.
    - D1 migrations, and an owner script that seeds judge accounts locally or prints the SQL to apply.
    - Auth per design 21: PBKDF2 through WebCrypto, HttpOnly, Secure and SameSite=Lax session cookies, login rate limiting, logout, session expiry, and CSRF protection on state-changing routes.
    - A budget ledger: each paid call is priced before it runs (an estimate from `@omni/llm` prices and speech rates), reserved, then settled with the actual cost. A call that would cross the cap is refused. The cap defaults to D7's USD 50 and comes from config. Per-session and per-user limits are enforced on the server.
    - Routes:
      - `/api/auth/*`;
      - the model proxy: `createChatCompletionsHandler` over `workersAi`, behind auth and the ledger;
      - the voice proxy: T21's `createSpeechHandler` over the Neurawaves provider with the Worker secret, with a size cap and rate limit on `/transcribe`;
      - session creation for live lessons (the Durable Object holds state and the budget meter, and gives the browser a WebSocket for cue events, which T21b uses);
      - render metadata and R2 upload and download.
    - The bundle guard: a script that builds the studio's browser entry and fails on any secret pattern or forbidden vendor name. A repo-wide secret scan runs alongside it, and both are wired into `pnpm` scripts that CI calls.
  - Done when:
    - Tests run on the local Workers runtime (Miniflare or the Workers Vitest pool, with an MIT or Apache license) and cover auth, cookies, rate limiting, CSRF, ledger refusals and settlement, both proxies against fakes, and the Durable Object's WebSocket.
    - P10 holds at 200+ fast-check runs, including concurrent calls racing for the last of the budget.
    - `wrangler dev --local`, or the test harness, serves a login and one proxied chat call against the fake provider.
    - The bundle guard fails on a planted key and on a planted vendor name, and passes on the real bundle.
    - The docs are written: `docs/agents/studio.md` and a runbook listing the owner's steps to create the resources, set the secrets and deploy.
- [x] T23 [SONNET xhigh] Studio UI, part 1: design system, shell, sign-in and the live lesson page. Covers R22.1 (login, live lessons) and R27.2. Depends on T15, T21, T21b and T22. Design section 21.
  - Result (2026-11-17): Preact UI on the theme tokens; initial bundle 13.8 KB gzipped with LiveKit in its own chunk; lessons in English and Arabic on the fakes; axe found 0 issues over 31 page states.
  - Deliverables, in this order, one commit each:
    1. The UI framework (Preact, MIT) and build in `apps/studio/browser`, served by the Worker as static assets. Design tokens come from `@omni/themes` (`toCssVariables`), with clay as the default and a theme switch; light and dark; right-to-left layout when the lesson language is Arabic; `prefers-reduced-motion` honored.
    2. The app shell: top bar (product name, budget left, theme switch, account menu with sign out), navigation to Live, Studio, Library and Themes (the last three are filled by T23b), responsive down to 375 px wide.
    3. Sign-in for judges, with clear errors for wrong credentials, rate limiting and an expired session.
    4. The live lesson page: pick a topic and language (English or Arabic) and an engine (Omni's own, or the hosted agent, whose LiveKit code loads only when chosen); the canvas drawn by `@omni/player` from the live session; the transcript with the word being spoken highlighted; cues marked on a strip as they fire; microphone permission and level, push-to-talk and an interrupt button; budget left updating after each turn; error states for no microphone, budget spent and a dropped connection.
  - Done when: the bundle guard passes; the initial bundle is at most 250 KB gzipped, with LiveKit in a separate chunk; with `dev:fake`, a headless browser signs in and runs one live lesson turn on the fake model and fake speech in English and in Arabic; screenshots at 1440 px and 375 px, light and dark, and Arabic RTL are taken and looked at; an automated accessibility check (axe-core, MPL-2.0 unmodified) reports no serious or critical issue; keyboard-only use reaches every control with a visible focus ring.
- [x] T23b [SONNET xhigh] Studio UI, part 2: the studio canvas, the render library and the theme gallery. Covers R22.1 (rest) and R27.2. Depends on T23 and T19. The benchmarks page waits for T31.
  - Deliverables, in this order, one commit each:
    1. Fixes from the conductor's review of T23: the budget shows cents (`$9.99 left`, not `$9.9923`); English labels inside a right-to-left lesson are isolated (`<bdi>` or `dir="ltr"`) so "2 so far · 0:03" no longer reorders; Skia's "Invalid args to trim()" is avoided by clamping stroke trims where the UI builds them.
    2. The studio canvas page: pick a scene from the examples (JSON scenes and the theme gallery scene, bundled or served as static files), play it in `@omni/player` with a timeline (play and pause, scrub, frame step, markers for anchors and cues, keyboard shortcuts), switch its theme live, and an inspector panel showing the scene tree with resolved values at the playhead. The inspector reuses T19's inspect logic through a browser-safe module (no Node imports), not a copy.
    3. MP4 export in the browser with the T5 export path, with progress and cancel, and an upload of the result to the render library.
    4. The render library: the signed-in user's renders on R2 (list, play, download, delete their own), with the small server routes that need (list and delete, each with tests, scoped to the owner, CSRF on delete).
    5. The theme gallery: the ten built-ins with their stills, contrast results and a live preview; "Use this theme" applies it to the studio canvas.
  - Done when: the same checks as T23 hold (bundle guard, initial bundle at most 250 KB gzipped, axe with no serious or critical issue, keyboard reach with visible focus, screenshots at 1440 px and 375 px, light and dark, looked at); with `dev:fake`, a headless browser plays a scene, scrubs, switches theme, reads a node in the inspector, exports a short MP4, finds it in the library, downloads it and deletes it.

## M6 Desktop and social
- [ ] T24 [OPUS max] Desktop module for Linux: recording, action log, control layers, safety gate and auto-edit. Covers R20; property P14. Depends on T8 and T19.
- [ ] T25 [SONNET xhigh] Social radar. Covers R21.1 and R21.2. Depends on T20.
- [ ] T26 [OPUS xhigh] Writer and auditor. Covers R21.3 and R21.4. Depends on T7 and T25.
- [ ] T27 [OPUS xhigh] Publisher, OAuth, approval queue and audit log. Covers R21.5 and R21.6; property P13. Depends on T26.

## M7 Integrations
- [x] T28 [OPUS xhigh] Neurawaves developer keys, in `/home/hassenhamdi/Neurawaves-project` on branch `dev-keys`, with no deploy. Keys are hashed and scoped (tts, stt, voice-design, voices), with a spend cap per key, header auth on those routes, an admin script that mints keys, and tests. Covers R14.6 and R26.1. Has no dependencies.
- [x] T28b [OPUS xhigh] Bill early-closed speech streams for the audio already sent. Today a client abort settles as failed at 0 credits, while the provider has already been paid. Same repo and branch, with no deploy. Must land before any key leaves the owner's own servers. Depends on T28.
- [ ] T29 [SONNET xhigh] Kiro Crew app in a new local repo `omni-crew`. Covers R23. Depends on T19 and T27.
- [x] T30 [SONNET high] Kiro power and Kiro hooks, in the formats current Kiro documents (checked 2026-11-17; copies in the conductor's notes). Covers R29. Depends on T19.
  - Result (2026-11-17): `kiro/power-omni/` (plugin.json, mcp.json, four skills), four hooks in `.kiro/hooks/`, `pnpm omni:link` for the PATH step, 65 tests in `@omni/kiro`, `docs/kiro.md`. Not yet tried inside a real Kiro session; Kiro's docs do not name the file-path field of a file-save event, so `scripts/hooks/event.ts` accepts several.
  - Deliverables, in this order, one commit each:
    1. A power in `kiro/power-omni/` following the Agent Plugins format Kiro uses: `plugin.json` (schema `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`, kebab-case `name`, semver `version`, `description`, `author.name`, activation `keywords`, `license`, `repository`), `mcp.json` (schema `https://agent-plugins.org/schemas/1.0.0/mcp.schema.json`, one stdio server running `omni mcp`), and `skills/` with short SKILL.md files: write a scene, render and check it (the stills, sheet and inspect loop), narrate with cues, and pick or generate a theme. A documented way to put `omni` on the PATH without root, which the power's `mcp.json` relies on.
    2. Project hooks in `.kiro/hooks/*.json` (format `version: "v1"`, PascalCase triggers, `matcher`, `action.type` command or agent): a `PostFileSave` hook that runs `omni check` on a saved scene file; a `PostFileSave` guard that fails when a saved file names the voice vendor or holds a key pattern; an agent hook that reminds the agent to run the golden and parity checks after edits under `packages/core` or `packages/render`; and a `Stop` command hook with a `confirm` block that runs the touched packages' tests. Command hooks read the event JSON from STDIN as the docs describe, through small scripts in `scripts/hooks/`.
    3. Tests: the manifest and `mcp.json` carry every field Kiro's docs require; every hook file matches the documented schema and names a documented trigger; each hook script, fed a sample event on STDIN, does the right thing (passes a good file, fails a bad one).
    4. `docs/kiro.md`: how this project used Kiro (the spec in `.kiro/specs/omni/`, steering, hooks, the MCP server, the power, property tests for P1 to P15), written for the Devpost write-up, with file links.
  - Done when: the tests pass; the power folder installs through Kiro's "Import power from a folder" on paper (every documented required file and field present); `omni mcp` starts from the command in `mcp.json` after the documented PATH step.

## M8 Proof and polish
- [ ] T31 [SONNET xhigh] Benchmarks against Remotion and HyperFrames. Covers R24. Depends on T17.
- [ ] T32 [SONNET xhigh] Agent evals across models and efforts. Covers R25. Depends on T18 and T19.
- [ ] T33 [OPUS xhigh] Independent review with fresh context, repeated at the end of each milestone. Its findings become tasks.
- [x] T34 [SONNET xhigh] Examples gallery, trimmed for submission (owner, 2026-11-17): eight finished examples on the packs that exist today, each in a different theme, in two parallel batches (T34a and T34b, four each). Covers R11.5. Depends on T15, T19b and the packs built so far. The rest of the 24 waits for T11 to T14.
  - Each example lives in `examples/gallery/<name>/` with `scene.ts` (and `scene.json` from `omni scene print` where the scene has no TS expressions), `brief.json` that passes `omni brief check`, a `README.md` (what it shows, the Omni features it uses, the render command), a frame sheet PNG at most 1280 wide, and golden hashes at three frames in the examples test suite. Narration uses the fake voice in tests; the README gives the command for real voices.
  - T34a: `quadratic` (the quadratic formula derived step by step with narration cues, chalk, 16:9, 30 to 45 s); `triangle-ar` (an Arabic geometry lesson with right-to-left captions, paper); `kinetic-title` (a kinetic typography opener: per-grapheme reveals, variable weight, swiss); `vertical-short` (a 9:16 social short with burned-in captions inside the platform safe zones, playful).
  - T34b: `data-story` (an animated bar and line chart built from a small CSV with layout and vector, newsroom); `terminal-explainer` (a CLI walkthrough with typed commands and colored output, terminal); `blueprint-system` (a system diagram whose boxes and arrows draw on, with a mask reveal, blueprint); `sound-logo` (a logo sting cut to synthesized sound effects on beat anchors, with grain and a color grade, noir).
  - Done when: all eight render with `--workers 1` at their target size; each frame sheet has been looked at and reads as finished work, not a test; the goldens pass; `omni check` passes on every scene; no third-party asset, trademark or music is used.
- [x] T35 [SONNET xhigh] Submission assets, in two parallel tasks. Depends on most tasks. Deploying the studio and making the repo public wait for the owner.
  - T35a [SONNET high] Written materials:
    1. The root `README.md` rewritten for judges and developers: what Omni is in two sentences, a 30-second quick start from a fresh clone (install, `omni doctor`, render a gallery example, `pnpm omni:link`, the MCP server and the Kiro power), the gallery with its sheets, the studio and live lessons, how it compares with Remotion and HyperFrames (only claims backed by tests or measurements in `docs/progress/`), the license, and links to the docs.
    2. A docs site built from `docs/agents/` and `docs/api/` into static HTML with a small script in the repo (no new heavy framework; an MIT or Apache generator is fine), styled with the clay theme tokens, buildable with one command, not deployed.
    3. `docs/submission/writeup.md`: the Devpost write-up (inspiration, what it does, how it was built and how Kiro was used, with links to `docs/kiro.md`, challenges, accomplishments, what is next), the category (Frankenstein) with a reason, and the disclosure of pre-existing work (Neurawaves, its voice API, and what existed before the hackathon).
    4. Short posts for X, LinkedIn and Bluesky, each within the platform's length, in plain human wording. Owner, 2026-11-19: the posts, the blog draft and the Devpost form sheet are kept outside the repository (`kiro/test/posts.test.ts` checks them when `OMNI_SUBMISSION_DIR` names their folder).
  - T35b [SONNET xhigh] The demo video, made with Omni, at most 3 minutes, 1920x1080 at 30 fps, with an `.srt`:
    1. `examples/demo/brief.json` (passes `omni brief check`) and a storyboard: the problem, Omni rendering a gallery piece from code, the agent loop (`omni check`, `omni sheet`, `omni inspect` in the terminal theme), the studio canvas and theme switch, a real live lesson in English and Arabic with visuals landing on the spoken words, the Kiro power and hooks, and a close.
    2. Screen footage captured from the studio on `dev:fake` and `dev:hosted` with one headless browser (frames or a screencast), and terminal scenes rebuilt as Omni scenes, never screen-recorded from the user's desktop.
    3. Narration in English through the private voice bridge with a Neurawaves house voice, cues pinned to words, burned-in captions, a synthesized music bed ducked under the voice, loudness at -14 LUFS.
    4. The final MP4 and `.srt` in `out/demo/` (not committed), a frame sheet committed as `examples/demo/sheet.png`, and the scene sources committed.
  - Done when: the README quick start works from a fresh clone in a temp folder; the docs site builds; the write-up and posts exist and name no third-party trademark; the video is at most 3 minutes, its sheet has been looked at, it uses no third-party asset or music, and its real-call spend is logged and under USD 0.60.
- [ ] T36 [OPUS max] Readiness and polish audit, with fresh context, repeated until clean.
  - Walk the judges' path from a fresh clone: install, run, render the examples, sign in to the studio, run a live lesson in both engines, export a video.
  - Check every Devpost requirement: a public repo with an OSI license shown in the About section, `.kiro/` committed, a working app URL with test credentials, a video of 3 minutes or less showing the app working, no third-party trademarks or copyrighted music, and disclosure of pre-existing work.
  - Review UI polish against the frontend skills, docs accuracy, examples quality and the demo video.
  - Every finding becomes a task.
  - Done when: two audits in a row find nothing blocking.
  - Round 1 (2026-11-17, `docs/progress/audits/T36-round-1.md`): 0 blocking, 7 should-fix, 7 polish. The conductor fixed F04, F05, F07, F09, F10, F11 and the package fields of F14. F03 (personal email on 18 merge commits) waits for the owner. The rest:
- [x] T36a [SONNET xhigh] Studio fixes from audit round 1, in this order, one commit each: F01 (`dev:fake` offers only Omni's own engine, or defaults the pick to it when it is ready); F06 (refresh the budget after a failed hosted join, and while a hosted call's hold is open); F14 (the Worker serves the app shell for unknown page routes, JSON stays for `/api/*`); F13 (find the studio test that leaves a request open and close it, so no "Worker hung" line prints); F02 (RUNBOOK: the hosted adapter must be reachable over public HTTPS from the Worker, how to check `/api/config`, and step 2.3 only for `STUDIO_MODELS`); F08 (Arabic lessons: interface strings in Arabic, readable cue names, Arabic-Indic digits on Arabic boards, a mirrored Send icon, and the step pill isolated so "Step 2 of 3:" does not reorder). Done when T23's checks hold (bundle guard, initial bundle at most 250 KB gzipped, axe clean, keyboard reach), the full ui-check passes, and Arabic screenshots at 1440 and 375 px have been looked at.
  - Done 2026-11-17. The Sonnet run committed F01 and F06, then stopped on the account's monthly usage limit; the conductor finished F14, F13, F02 and F08. F13: the fake model's hanging reply never ended because the local runtime does not pass a client's disconnect to the Worker; it now ends on cancel or after 1 s, and the abandon test waits for the settled row. F08: `browser/live/strings.ts` holds the page's words in both languages, problems are written in the lesson's language, cues are named in words ("Highlight bar 1", "إبراز الشريط ١"), boards and the strip use Arabic-Indic digits in Arabic. Checks: studio 192 tests with no hung line, ui-check 180 checks with axe clean (new `lesson-ar-narrow` scenario), Arabic screenshots at 1440 and 375 px viewed, initial bundle 15.1 KB gzipped, lint, secret, bundle, license and vendor scans, docs site, agent 193.
- [x] T35c [SONNET high] Demo video update after T36a: crop or zoom the studio and lesson footage to the canvas, transcript and cue strip so interface text reads at 720p (F12), and re-capture the Arabic lesson footage with T36a's Arabic interface (one real hosted run, at most 100 s). Re-render with the existing narration and mix; no new narration.
  - Done 2026-11-17 by the conductor (subagents were stopped by the account's monthly usage limit). The footage window has a camera (`kit.ts` `View` and `CameraMove`): the whole lesson page at 1.22 times, the board with its cue strip at 1.63 to 1.65 times, the studio canvas with its timeline at 1.57 times; rings move with the footage. The Arabic lesson was re-captured once (real call, 100 s, USD 0.058 in the studio ledger, logged in the bridge's cost log): it ran to the limit because the capture waited for the English "Ready" label, now the state attribute. The Arabic boxes were re-measured (the Arabic heading puts the page about 18 px lower). The film is 169.4 s, -14.1 LUFS, true peak -1.3 dBFS, same narration and captions; the old cut is kept as `out/demo/omni-demo.t35b.mp4`. Checks: frames of all six changed scenes and the film's sheet viewed, examples 130 with the footage on disk, lint, vendor scan of the sources, MP4 and captions.

- [x] T37 [conductor, Opus] Live generative motion, bring your own model, and the showreel (owner, 2026-11-18). The live engine draws what the model invents (generative verbs, reusable names, a `stage` camera); `@omni/acp` makes any ACP agent (Kiro) Omni's model, as a provider with one primed session and as an OpenAI-compatible server on 127.0.0.1; `@omni/llm` gets 16 bring-your-own-model presets and a realtime verdict, and the CLI takes them as `--provider`. The live episode (`examples/live-agent`): Claude Haiku 5.5 through Kiro over ACP drives a session with tools, a synthetic viewer interrupts, the take renders to a finished episode. The video is replaced by a showreel (`examples/showreel`), one composition that nests the gallery and the episode; it drops the made-with-Kiro section, by the owner's call. Done when the episode and the showreel render from a real take, every number on screen comes from a file, and the touched packages' tests, typecheck, lint and the vendor scan pass.
  - Done 2026-11-18. Take 4: 120 s, 15 `speak` calls, 57 cues over 13 verbs, none dropped, p95 4 ms; transcription 0.65 s; answer 5.7 s after the question. Benchmark through Kiro (7 models, 3 sections each): Haiku 6.2 times faster than speech, Sonnet 5.5 0.7 times at default effort. Core fix found on the way: `nest()` now prefixes the node ids in layout relations. Real spend today: USD 0.22 of voice (163 calls: all takes, probes and narration) and about 4.3 Kiro credits (benchmark 3.99, takes and probes about 0.35).

- [x] T38 [conductor, Opus] Three-minute demo film (owner, 2026-11-18: "from code and from videos, where every second counts"). `examples/film`: one composition cut from the showreel (nested once, played through a time-remap curve), four footage scenes of the earlier demo (problem, agent loop, studio, themes) with their own narration, a third live-episode excerpt, and the hosted English and Arabic lessons side by side, cropped to their boards. The re-planning wait inside the viewer excerpt is cut (5.6 s in take 5), with a label on screen. Owner, 17:02: the tutor gets its own voice (Luminous Expressive Female, take 5), and the videos and docs name ACP harnesses in general instead of one. One new narration line (USD 0.003). Captions file from `captions.ts`. Owner, 18:50: Kiro is listed again with OpenCode and Claude Code; the tutor voice is "explainer" (`be01ea92181349ea8a9d9036208389fb`, take 11); the viewer's question streams to realtime transcription (`listen` on the provider interface, final text 0.81 s after the question, against 3.2 s in take 5); the closing line is re-narrated with plain-language directions for the expressive model (`[warm, quietly proud]`, `[short pause]`, `[breath]`), which are acted, not read. Done when it renders under 3 minutes, every part has been looked at in stills, and the examples typecheck.

## Owner actions (outside the build)
- (Dropped 2026-11-17 with Ember, D3: no AI Gateway credits are needed.)
- Approve deploying the Neurawaves developer keys (T28) and the studio (T22, T23).
- Create the X, LinkedIn and Bluesky apps and accounts, and enter their OAuth credentials as secrets.
- Enter the Tavily key as a secret for the studio and the Crew app.
- Request the TikTok and YouTube audits and Reddit API access.
- Register on Devpost, and send the Kiro credit form by Dec 1.

## Convergence
The conductor runs this loop:
1. Pick the ready task.
2. Dispatch it with its routing.
3. Re-run its checks.
4. Accept it, or reopen it with findings.
5. At the end of each milestone, run T33 and add its findings as new tasks.

The loop stops when:
- every task is done;
- `pnpm -r typecheck`, `pnpm -r test`, `pnpm lint` and the determinism and parity gates pass;
- two reviews in a row find nothing blocking;
- T36's readiness and polish audit passes twice in a row;
- `bench/RESULTS.md` and the eval results are recorded, with every target either met or its miss explained;
- only owner actions remain.
