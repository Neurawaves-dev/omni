# Design: Omni

## 1. Overview

Every authoring surface compiles to one IR. `evaluate(ir, t)` turns the IR into a FrameState: a flat, fully resolved draw list. `draw(frameState, surface)` paints it on a backend. The offline renderer encodes frames and the mixed audio to a file. The live player maps the audio clock to t, and accepts streaming edits to the IR while it plays.

```
authoring:  TS API | JSON scene | cue script | web layer | assets (SVG, Lottie, video, audio)
   -> compile -> IR (JSON, versioned, content-hashed)
   -> resolve: anchors (words, beats, markers), fonts and shaping, math paths, simulation checkpoints
   -> evaluate(t) -> FrameState (pure)
   -> draw -> backend surface -> RGBA pixels
   -> encode (ffmpeg | WebCodecs) + audio mix -> file

live:  model stream -> cue parser -> sentence speech requests -> audio clock -> evaluate(t) -> draw (rAF)
```

The research behind these choices is in `docs/research/2026-11-14-motion-research.md`.

## 2. Where Omni aims to lead, and how that is measured

| Axis | Mechanism | Measured by |
|---|---|---|
| Agent success | Small core, progressive docs, anchors, layout by relation, text inspection, errors that name the fix | evals (R25) |
| Render speed | Draw straight to pixels and pipe them to the encoder, with no per-frame browser capture for 2D | bench (R24) |
| Memory | No browser needed for 2D renders | bench (R24) |
| Determinism | Pure evaluation, seeded randomness, fixed-step simulation | hash gates (P1, P2) |
| Sync | Word, beat and marker anchors | cue error in ms (R15.6) |
| Live and rendered parity | The same IR and drawing code in both | SSIM gate (R3.2) |
| Text in any script | HarfBuzz and ICU through CanvasKit | Arabic golden tests (T3) |

Remotion keeps the lead on ecosystem size, and HyperFrames on treating any web page as a frame. Omni covers the second with its web layer, at their speed.

## 3. IR

```ts
type Composition = {
  irVersion: 1; id: string; width: number; height: number;
  fps: { num: number; den: number }; durationFrames: number;
  seed: number; theme?: ThemeRef; root: NodeId;
  nodes: Record<NodeId, Node>; anchors: Record<AnchorId, Anchor>;
  audio: AudioGraph; assets: Record<AssetId, AssetRef>;
};
type Node = {
  id: NodeId; type: string; parent?: NodeId; children: NodeId[];
  props: Record<string, Prop>; window?: [TimeRef, TimeRef]; time?: TimeOp[]; layout?: LayoutSpec; meta?: Record<string, unknown>;
};
type Prop = Const | Keyframes | Tween | Spring | Expr | Driver;
type TimeRef = number | { anchor: AnchorId; offset?: number; edge?: 'start' | 'end' };
type Anchor = { id: AnchorId; kind: 'word' | 'beat' | 'marker' | 'event'; ref: string; time?: number; end?: number; scope?: string };
```

- `Node.time` holds time operations (shift, rate, speed ramp, loop, hold, remap) applied to the node's local clock. Visibility windows are in the node's local time (added in T1).
- `Anchor.end` is the end of a word or span, and `Anchor.scope` limits an anchor to a nested composition (added in T1).

- The frame index is the canonical time key, with t = frame × den / num. The API accepts seconds.
- Node types come from a registry, so packages and packs add types without touching the core.
- Canonical JSON (sorted keys, normalized numbers) is hashed with BLAKE3 from `@noble/hashes`. Subtree hashes key every cache.
- `irVersion` comes with migrations. Round-tripping must be lossless (P11).

## 4. Time and animation

- **Cubic-bezier:** solve x(u) = t with Newton's method (8 iterations), falling back to bisection (20 iterations). Fixed iteration counts keep it deterministic.
- **Named easings:** linear, sine, quad, cubic, quart, quint, expo, circ and back (with an overshoot parameter) in in, out and in-out forms, plus elastic and bounce.
- **Springs** use the closed-form damped oscillator for under-, critically and over-damped cases, with initial velocity. They are exact at any t, and the settle time is computed rather than simulated.
- **Composition helpers:** stagger, sequence, loop (with ping-pong), hold, nested compositions with time remap curves, and speed ramps.
- **Expressions** in the TS API are pure functions `(ctx) => value`, where ctx carries t, frame, props, anchors, rng and theme. The JSON format uses the safe expression language (section 13).
- **rng(seed, nodeId, prop)** is a PCG32 stream seeded from a hash of all three, so each node's randomness is independent of every other node.
- **Purity guard:** during evaluation and drawing, tests replace `Date.now`, `performance.now`, `Math.random`, `setTimeout` and `setInterval` with functions that throw (R1.5).

## 5. Rendering

- **Backend interface:** `createSurface(w, h)`, `draw(frame, surface)`, `readPixels(surface) -> RGBA`, `dispose()`.
- **Backends:** Node raster (`MakeSurface`), browser WebGL (`MakeWebGLCanvasSurface`), browser raster (`MakeSWCanvasSurface`, for exact parity), and headless Chromium for 3D and web layers.
- **The draw list** executes save and restore, matrix concatenation, path and rect clips, `saveLayer` for opacity, blend modes and effects, paints with shaders, paragraphs, images with explicit sampling, and runtime effects.
- **Frame hashes:** SHA-256 of the RGBA bytes. `node:crypto` in Node, SubtleCrypto in browsers.
- **Parallel render:** frame ranges are split across `worker_threads`. Each worker loads CanvasKit once, renders its range, and encodes it as a closed-GOP chunk. Chunks join with ffmpeg's concat demuxer, without re-encoding. The default is 2 workers on the dev machine, configurable.
- **Encoder:** raw RGBA goes to ffmpeg over stdin (`-f rawvideo -pix_fmt rgba`). Codec presets cover libx264, h264_nvenc, hevc_nvenc, libsvtav1, VP9 with alpha, ProRes 4444, GIF (palettegen) and PNG sequences. A hardware encoder is used only after `ffmpeg -encoders` lists it and a one-frame trial succeeds.
- **Layer caching:** a subtree is drawn from the cache only when its draw ops are identical in the next frame, its blend modes stay inside it, and a measured cost model says caching is cheaper than drawing. Cache keys are BLAKE3 hashes of the drawn ops. The cache is an in-memory LRU of 128 MB, so it never changes the output bytes. Nothing persists across runs, and subtrees with TS expressions are marked non-persistable. Video frames (T8) must carry their frame time in the draw op, so a cached layer never goes stale.
- **Static evaluation (T1b):** core still re-evaluates static subtrees every frame. The reference scene takes 5.9 ms per frame with its static dot field and 1.1 ms without, so caching evaluation of unchanged subtrees is the next speed lever.

## 6. Text

- `packages/text/fonts/manifest.json` lists each family's files, SHA-256, license and source URL. The curated OFL set covers sans, serif, mono, Arabic (naskh and kufi), handwritten and math, plus Noto fallbacks.
- Paragraphs are built from theme type tokens. Kinetic units (graphemes, words, lines) come from the paragraph's shaped lines and range rectangles.
- **Cluster-safe reveal:** for scripts that join letters, effects animate masks over range rectangles of a single shaped run. They never split the run into separate glyph nodes (P12).
- Auto-fit uses a binary search on font size against the box. Text on a path uses `ContourMeasure`. Variable font axes are animatable properties.
- Missing glyphs are detected by checking the font coverage of the fallback chain before shaping.

## 7. Layout

- Yoga lays out flex containers. Relations (below, leftOf, alignX, inside and so on) then compile to kiwi.js constraints with strengths: required, strong, medium and weak.
- Format presets define safe-zone rectangles. Nodes flagged `safe` are constrained inside them.
- **Collision pass:** AABB overlap tests run among nodes flagged `avoid`, resolved by the minimum translation vector, up to 8 passes. Any overlap left over is reported (R6.3).
- Layout results are cached by a hash of their inputs, and recomputed only when animated inputs change.

## 8. Vector and effects

- Path booleans use CanvasKit `Path.op`, and trim paths use `ContourMeasure`.
- **Morph:** split or merge subpaths so both shapes have the same count, resample each contour by arc length, rotate the point order to minimize total distance, then interpolate. The idea is ported from Manim and flubber.
- SVG import turns paths, groups, transforms and gradients into nodes. Lottie plays through Skottie (`MakeManagedAnimation`) and seeks by frame.
- An effect registry holds runtime effects (SkSL) with uniforms bound to properties: grain, vignette, blur, glow, LUT color grading, chroma key, and transitions (wipes, pushes, zooms, crossfades, shape reveals).

## 9. Math and geometry

- MathJax 4 renders TeX to SVG in Node and in browsers. Terms carry ids through `\cssId{...}`. Paths convert to CanvasKit paths and are cached by TeX hash.
- **Term morph:** terms match by id first, then by an LCS over glyph sequences. Matched groups morph or move, and unmatched ones fade or scale. The idea is ported from Manim's TransformMatchingTex.
- **Geometry** is a construction graph whose dependents re-evaluate when animated parameters change. Labels try candidate positions around their anchor and take the one with the least overlap.
- **Plots** use adaptive sampling (subdividing where curvature is high) and detect discontinuities. Implicit curves use marching squares.

## 10. Physics

- Rigid bodies use Rapier's deterministic WASM build, with world snapshots as checkpoints.
- Particles, springs and orbits use semi-implicit Euler or RK4 at a fixed dt of 1/240 s. Waves and small-angle pendulums use analytic forms where they exist.
- A checkpoint is stored every simulated second, keyed by the node's IR hash. Seeking restores the nearest checkpoint and steps forward (P2).

## 11. Media

- **Node decoding:** ffmpeg subprocesses, with an ffprobe keyframe index. A seek decodes from the previous keyframe, and an LRU cache bounded by memory holds frames.
- **Browser decoding:** Mediabunny demuxes and WebCodecs `VideoDecoder` decodes, with the same cache policy.
- Edits are IR clips (in and out points, speed curves, reverse, freeze), not baked files. `omni edit --bake` uses ffmpeg directly when only cuts and joins are needed.
- **Reframe:** a subject track (MediaPipe face detection in browsers, ONNX in Node, optional) is smoothed into crop keyframes.

## 12. Audio

- The DSP is written in TypeScript (Float32, 48 kHz, 128-sample blocks). The same module runs in Node and in an AudioWorklet, so live and offline sound the same.
- **Graph nodes:** clip, synth and voice sources; gain; pan; biquad EQ; compressor; a two-stage true-peak limiter with 4x oversampling (the running-minimum queue holds window size plus one entries, fixed in T6b); convolution reverb with a generated impulse response; delay; and an envelope follower that drives sidechain ducking.
- **Synth:** polyBLEP oscillators, seeded noise, ADSR envelopes, filter sweeps and FM. Presets are JSON recipes, and themes choose a palette of presets.
- **Loudness:** BS.1770-4 K-weighting on 400 ms blocks, with an absolute gate at -70 LUFS and a relative gate at -10 LU. Platform targets live in a table that cites its sources.
- **Beats:** spectral-flux onsets with an adaptive threshold (STFT 2048/512), tempo from the autocorrelation of the onset envelope, and beat tracking by dynamic programming.

## 13. Declarative scenes and the expression language

- JSON scenes mirror the TS builders one to one, and their JSON Schema is generated from the TypeScript types.
- The expression language is parsed by a hand-written Pratt parser into an AST that runs in a small interpreter. It has numbers, vectors, colors, arithmetic, comparisons, `if`, and whitelisted functions (`lerp`, `ease`, `clamp`, `wiggle`, `noise`, `rng`, `sin`, `cos`, `anchor`, `prop`, `theme`). It has no property access to host objects and no `eval`.
- The compiler collects every error with its JSON path, an error code and a fix hint, and never stops at the first one (R18.3).

## 14. Speech and anchors

**Cue script grammar** (PEG):
- Narration is plain text.
- `{verb target args...}` is a cue. `{mark name}` sets a marker, and `{pause 0.4}` adds a pause.
- `[direction]` is a voice direction. It is passed to the provider when supported, and stripped otherwise.
- `@speaker:` starts a dialogue turn.
- Modifiers: `{... @end}` fires at the end of the previous word, `{... +0.2s}` or `{... +200ms}` adds an offset, and `{... ~}` spans until the next cue. Offsets always need a unit, so a negative number argument is quoted: `{move x "-20"}`.
- Arguments may be quoted. `\{`, `\}`, `\[`, `\]` and `\\` are escapes.
- `@speaker:` starts a turn only at the start of a line (as built in T7).

**Alignment:**
- Narration tokens and provider words are normalized: case and punctuation, numbers to their spoken form per language, and Arabic diacritics, tatweel and alef variants.
- The two token lists are aligned with Needleman-Wunsch at fixed costs. Each cue maps to its word time.

**Provider interface:**
- `synthesize`, `stream` and `transcribe`.
- `stream` yields events: `meta` (with `timing: 'exact' | 'none'`), `audio` chunks and `words` (`[{ text, start, end }]`).
- The Neurawaves adapter maps these to `POST /api/tts` (server-sent events) and `POST /api/stt`, with the developer key in a request header. The keys themselves are task T28.
- A fake provider produces deterministic audio and word timings for tests.

**Fallback timing:** when `timing` is `none`, the generated audio is transcribed to get word times.

**Re-voicing:**
1. The model translates or rewrites the narration with cue tokens left in place.
2. The validator checks that the cue multiset and order are unchanged.
3. The narration is synthesized, aligned, and the anchors are updated (P5).

**Captions:** line breaking with balance, at most 2 lines, 32 to 42 characters per line depending on the format, each caption shown 0.8 to 6 s, with direction-aware layout (P8).

## 15. Live runtime

**Pipeline in the browser:**
1. Input is typed text, or the microphone through VAD (`onnxruntime-web`). Each utterance is transcribed through the studio Worker.
2. The model's reply streams through the Worker into an incremental cue-script parser, which emits one unit per sentence, with its cues.
3. Speech is requested per sentence, at least 2 sentences ahead, and its audio buffers are scheduled on the AudioContext.
4. Word timings resolve each sentence's anchors as they arrive.
5. A look-ahead scheduler applies IR mutations at their anchor times, and requestAnimationFrame draws `evaluate(t)` with t taken from the audio clock.

**Readiness:** each cue declares the assets it needs, and preparation starts when the cue is parsed. If an asset is still not ready at the boundary of its sentence, the scheduler waits up to 600 ms. After that it holds the narration until the asset is ready (R15.2).

**Barge-in:**
1. When VAD detects speech, gain ramps to 0 over 80 ms and the sources stop.
2. The interrupted word index is recorded, and pending speech and cues are cancelled.
3. The scene is kept, and the model receives `{ interruptedAt: wordIndex, sceneSummary }`.

**Drivers:** a property can be bound to a live value stream, with smoothing. Bound values are never spoken by default (R15.4).

**Recording:** an append-only log of `(audioTime, mutation)` plus the audio segments compiles to a Composition (R15.5).

**Model prompt:** a compact cue-language card, the scene summary (node ids, types, bounds, visibility), the theme tokens, and rules: speak in short sentences, and put each cue just before the word it belongs to.

**Metrics** per turn: time to first audio, cue error (actual fire time minus word start), underruns and holds (R15.6).

### 15b. Hosted agent engine (R15.7 to R15.9)

A hosted voice-agent platform runs the call: speech recognition, endpointing, barge-in, speech synthesis, tool execution, recordings and telephony. The platform verified on 2026-11-15 also offers 52 speaking languages (including Arabic and French) through its cascade speech models, and a full-duplex model that speaks English only. Omni plugs into three of its documented hooks:

1. **Custom model endpoint.** The platform sends `POST {base}/chat/completions` (`stream: true`) with the assembled context, the tools in OpenAI function format, and a `extra_body` object that Omni sets per session at creation. Omni's endpoint (a route in the studio Worker) calls the model, with Muse Ember through the Workers AI binding at `minimal` effort as the default.
   - It adds the scene summary from the session's Durable Object, plus a canvas or camera snapshot when the question is visual.
   - It streams back only speakable text.
   - Cue tokens are cut out of the stream and published, with their character offsets in the spoken text, to the session's Durable Object. The browser receives them over its WebSocket.
   - Platform limits to respect: a 10 s cap per request with one retry, and a recommended time to first token under 800 ms.
2. **Client tools.** Canvas actions that may pause speech (`scene_state`, `snapshot`, `goto_step`, `reset_board`) are client tools. The browser runs them and returns compact results (the data channel caps a message at 64 KB). Word-timed visuals stay inline cues, because a tool call ends the spoken segment.
3. **Transcript pacing.** The platform streams the agent's transcript in step with audio playback, and an interrupted segment closes with only the words actually spoken. The browser aligns that transcript to the endpoint's spoken text with `@omni/speech`'s aligner, and fires each cue when its offset is reached. Cues after an interruption point are cancelled.

The browser talks to the platform through `livekit-client` (Apache-2.0) and Omni's own implementation of the documented message protocol (`agent-event` and `client-event` topics, `lk.transcription` text streams, the `lk.agent.state` attribute). No vendor SDK goes into the bundle. The studio Worker mints sessions server-side, with the vendor's base URL and key held in Worker secrets.

**To measure (T21b):**
- the granularity of transcript pacing, and the cue error it gives (target at most 150 ms at p95);
- Ember's time to first token at `minimal` effort;
- whether the LiveKit URL the platform returns exposes the vendor's name in network traffic;
- the platform's per-minute agent price, which its pricing page does not list.

## 16. Quality

- Checks run on the IR, on evaluated FrameStates (sampled at scene boundaries and every k frames), on rendered pixels (contrast, and flashing per the WCAG 2.3.1 general flash thresholds), and on the audio mix.
- **Check registry:** each check has an id, severity (error, warn, info), scope, a fix hint and a doc anchor. Output is JSON and human-readable text.
- **Frame sheet:** a grid of k frames per scene, labeled with timecodes and scene names.
- **Cliché lint:** the rules from R16.4 can be overridden per brief.
- **Model review:** the rubric covers hierarchy, spacing, legibility, the purpose of each motion, continuity, theme fit, clichés and sync. The model returns JSON issues with time ranges.

## 17. Agent surface

- The CLI runs on a tiny command framework. `--json` gives machine output.
- The MCP server runs over stdio, with HTTP optional, and exposes 10 tools: `omni_docs`, `omni_exec`, `omni_render`, `omni_stills`, `omni_sheet`, `omni_check`, `omni_inspect`, `omni_voice`, `omni_assets` and `omni_project`. `omni_exec` runs a TS or JSON scene in a sandboxed worker and returns compile errors and a check summary.
- **Docs:**
  - `docs/agents/INDEX.md` is at most 60 lines and points to the topic pages.
  - The API reference is generated from TSDoc into `docs/api/`, and is opened only on request.
  - The error catalog has a test: every thrown `OmniError` code must have a catalog entry.
- **Pipeline:** brief, then storyboard (scenes with intent, duration, anchors and assets), then stills (one key frame per scene), then check, then render.
- **"Model decides" styling:** when a brief names no theme, `omni storyboard` proposes three themes with reasons.
- **Scaffolds:** `omni new` writes a folder with `index.ts`, `README.md` and a passing test into the matching registry.

## 18. Themes

- **Tokens:**
  - Color roles: bg, surface, ink, muted, accent, accent2, positive, caution, negative and grid, in OKLCH with sRGB fallbacks.
  - Type: display, body, mono and math families, a scale, tracking and weights.
  - Shape: radius, stroke weights and corner style.
  - Texture: grain, paper and scanlines.
  - Motion: an easing set, spring presets, duration scale, stagger, overshoot policy and camera behavior.
  - Sound palette, and caption style.
- **Resolution order:** theme tokens, then pack defaults, then node overrides.
- **Built-ins:** terminal, clay, swiss, blueprint, chalk, noir, newsroom, playful, scientific and paper. Each ships a gallery render.
- **Generator:** from a brief (a model fills the schema, and the validator repairs contrast), or from a reference (a model describes palette, type and motion, which map to tokens).

## 19. Desktop (Linux first)

- `dbus-next` talks to the ScreenCast, RemoteDesktop and Screenshot portals, to KWin scripting on KDE (window list, focus and geometry), and to AT-SPI through `org.a11y.Bus`.
- **Recording:** the ScreenCast portal streams through a PipeWire node into a GStreamer pipeline (software or NVENC H.264), or through OBS over websocket when OBS is running. The cursor is hidden in the capture and logged as its own track.
- **Input:** the RemoteDesktop portal's pointer and keyboard notifications, after the user approves the portal prompt. Restore tokens are used where supported.
- **Action gate:** every action is refused if its target's accessibility role is a password field or its window belongs to Kiro Crew's dashboard. Gating also enforces a rate limit and supports a dry-run mode. The portal session can be killed at any moment. Each action is logged before it runs (P14).
- **Auto-edit:**
  - Each action becomes camera keyframes: zoom 1.0 to 2.2 toward the target, dwell at least 0.6 s, with a capped pan speed.
  - The editor adds click marks and keystroke overlays, and cuts idle stretches.
  - Narration is drafted from the action log.

## 20. Social

- **Radar adapters:** Tavily, Bluesky, the Hacker News search API, RSS, the YouTube Data API, and X (opt-in, with a budget). Each returns a normalized `Item`: source, url, title, snippet, author, publishedAt, metrics, and fulltext only when the source allows it.
- **Processing:** deduplication by canonical URL and simhash, clustering by TF-IDF cosine (or embeddings when configured), and scoring by recency, velocity and relevance.
- **Writer and auditor** run through `@omni/llm` with JSON schemas. The auditor combines a rule engine (platform tables, word-list, duplicate detection) with a model pass for claims against sources.
- **Publisher:** OAuth 2.0 with PKCE and an encrypted token store. A state machine moves posts through draft, audited, approved, scheduled, then posted or failed. Requests use idempotency keys, and every step lands in the audit log.
- Platform rules (limits, costs, labels) live in `packages/social/rules/*.json`, each with a source URL and the date it was checked.

## 21. Studio app

- **Stack:** a Worker router, D1 (users, sessions, budget ledger, render metadata) and R2 (renders). A Durable Object per live session holds state and the budget meter.
- **Auth:** the owner seeds judge accounts. Passwords are hashed with PBKDF2 through WebCrypto. Session cookies are HttpOnly, Secure and SameSite=Lax, and login is rate-limited.
- **Budget:** each paid call is priced before it runs and recorded after, and a call that would cross the cap is refused (P10).
- **Models** run through the Workers AI binding with an AI Gateway id. Neurawaves is called with a Worker secret.
- **UI:** built on Omni's own player, with the framework chosen in T23 (Preact or Solid, both MIT), and premium quality per the frontend skills.
- **CI** scans the browser bundle for forbidden names and key patterns.

## 22. Correctness properties

| ID | Property | Requirements |
|---|---|---|
| P1 | `evaluate(ir, t)` is pure: equal inputs give deep-equal FrameStates, and rendering twice gives identical bytes on one backend | R1.2, R1.5 |
| P2 | The state at t is the same after sequential playback or a random seek, including simulations | R1.1, R9.2 |
| P3 | Cues fire in script order, resolved times never decrease, and each cue fires exactly once | R14.2, R15.1 |
| P4 | Every resolved cue time lies inside its clip window and the audio duration | R14.2 |
| P5 | Re-voicing keeps the cue set, order and targets; only the times change | R14.4 |
| P6 | Easings satisfy f(0)=0 and f(1)=1, monotone easings stay monotone, and springs settle within tolerance by their settle time | R1.3 |
| P7 | Required relations hold within epsilon, and safe-zone nodes stay inside or are reported | R6 |
| P8 | Captions cover every word once, in order, without overlap, within length and duration limits | R14.5 |
| P9 | Mixing is deterministic, ducking never raises music above its base, normalization hits the target within 0.5 LU on reference signals, and no sample exceeds the true-peak ceiling | R13 |
| P10 | Cumulative spend never exceeds the cap, and requests that would exceed it are refused | R22.2 |
| P11 | IR and JSON scenes round-trip: serialize, parse, serialize gives identical bytes | R18.1 |
| P12 | Reveal effects never split a joined cluster in scripts that join letters | R5.2 |
| P13 | The publisher never sends identical text to two accounts on one platform, and never posts without approval unless auto-post is on for that account | R21.5, R21.6 |
| P14 | No desktop action targets a password field or Kiro Crew's dashboard, and every action is logged before it runs | R20.3, R20.4 |
| P15 | The cue parser round-trips (parse after print gives the same AST), and malformed input yields positioned errors, never a crash | R14.1 |

## 23. Testing strategy

- Unit and property tests in every package. Property tests use fast-check with at least 200 runs each, and log the seed.
- Golden frame hashes for each reference scene and backend. SSIM parity runs in headless Chromium, one browser at a time.
- End-to-end CLI tests: init, render, check.
- Live mode is tested with a simulated clock, a fake model and a fake voice with known word timings, measuring cue error. Recorded fixtures of the Neurawaves server-sent event stream complement them.
- Benchmarks and evals run as separate harnesses (T31, T32).

## 24. Risks

| Risk | Mitigation |
|---|---|
| CanvasKit WebGL and CPU raster differ in antialiasing | CPU raster mode in the browser when exact parity is needed; tune the SSIM target |
| Node raster is slower than browser capture on simple scenes | Measure in T2, then use layer caching and parallel workers; publish the result either way |
| Arabic shaping in CanvasKit is untested here | Golden tests against Chromium's rendering in T3 |
| Cloudflare may not pass media input to Ember | OpenRouter fallback in `@omni/llm` |
| Neurawaves developer keys are not live yet | Fake provider and recorded fixtures until T28 is deployed by the owner |
| Only about 3 GB of RAM is free | Serialize heavy work; one build agent at a time |
| Social API approvals may arrive late | Private modes; the demo uses X, LinkedIn and Bluesky |
