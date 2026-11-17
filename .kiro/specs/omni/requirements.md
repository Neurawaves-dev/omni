# Requirements: Omni

## Introduction

Omni is an open-source (Apache-2.0) engine and kit for programmatic motion, video and audio. Coding agents drive it, and it runs live voice lessons in which speech and visuals stay in sync. It is built to succeed Remotion and HyperFrames, and it works for any topic and any visual style. Omni is a Neurawaves product, entered in Kiroween 2026 in the Frankenstein category.

## Decisions and assumptions (accepted 2026-11-14)

| ID | Decision |
|---|---|
| D1 | Kiroween category: Frankenstein. The rendered mode is called ALIVE and the live mode SALT. |
| D2 | Voices, transcription and voice design come from the Neurawaves API, through a server-side developer key. The company behind Neurawaves is never named. **Interim (owner, 2026-11-15):** until the Neurawaves developer keys are deployed, generative work calls the upstream voice vendor's API directly, through a private bridge module outside this repo (`/home/hassenhamdi/.kiro/crew/workspace/omni-voice-bridge`) that plugs in through Omni's provider-module hook. This repo stays provider-neutral. |
| D3 | Models are pluggable. The default is Muse Ember (`meta/muse-ember-1.0`) through the Cloudflare Workers AI binding, paid from AI Gateway credits. OpenRouter is the fallback where Cloudflare does not pass image, audio or video input. **Changed by the owner on 2026-11-17:** Ember is dropped as the live-lesson model. Live lessons run on the hosted voice platform's own model, whose tokens are in its per-minute price (T21d). The `@omni/llm` providers, Ember's included, stay available for the CLI and for Omni's own engine when a model is configured, but none is a default and no AI Gateway credits are needed. |
| D4 | The engine code is our own. Ideas from Remotion, HyperFrames, Motion Canvas, Manim, Theatre.js, Diffusion Studio and Screen Studio may be ported, but their code may not. GSAP is not used. |
| D5 | Repos: `Neurawaves-dev/omni` (this one) and `Neurawaves-dev/omni-crew` (the Kiro Crew app). Both stay private until submission week, are licensed Apache-2.0, and commit their `.kiro/` folder. |
| D6 | Platforms: the engine and renderer run on Linux, macOS and Windows with Node 22+. The live player runs in current Chromium, Firefox and Safari. The desktop module targets Linux with Wayland portals first, and reaches macOS and Windows through Kiro Crew's computer use. |
| D7 | The hosted studio's total spend cap during judging is USD 50. |
| D8 | Build routing: critical or complex tasks run on Claude Opus 5.5 at xhigh or max effort, and all other tasks on Claude Sonnet 5.5 at xhigh or max. **Changed by the owner on 2026-11-15:** every building task dispatched from then on runs on Claude Sonnet 5.5, at max effort for tasks tagged `max` and xhigh for tasks tagged `xhigh`, whatever their OPUS or SONNET tag. **Changed again by the owner on 2026-11-15:** Sonnet lost focus on long tasks, so every task dispatched from then on (building, review and audit) runs on Claude Opus 5.5 at xhigh, whatever its tag. Work Sonnet produced before the switch is assessed before it is merged. **Changed a third time by the owner on 2026-11-17:** every task dispatched from then on runs on Claude Sonnet 5.5, at xhigh for complex or long work and high for small, well-bounded work, whatever its tag. To keep Sonnet on track, the conductor splits large tasks, gives each an ordered checklist, and has agents commit after each step. The submission path in `tasks.md` goes first. |
| D9 | "Omni", ALIVE and SALT are working names. |
| D10 | Fonts are OFL. Themes never use third-party trademarks or logos. The warm editorial theme in the spirit of Claude's look is named "clay". |

## Glossary

- **Composition:** a sized, timed, renderable unit with a width, height, fps, duration and root node.
- **IR:** the serializable intermediate representation that every authoring surface compiles to.
- **Node:** an element of the scene graph, with a stable id and animatable properties.
- **Anchor:** a named point in time, defined by a spoken word, a beat, a marker or an event.
- **Cue:** an instruction inside narration that fires at an anchor, for example `{write eq.area}`.
- **Cue script:** narration text with inline cues and voice directions.
- **Theme:** a set of design tokens: color roles, type, shape, texture, motion language, sound palette and caption style.
- **Pack:** a domain module, such as math, physics, code, data, diagram, UI, kinetic type, formats, 3D or web.
- **Backend:** a drawing target: Node raster, browser WebGL, browser raster, or headless Chromium for 3D and web layers.
- **Check:** an automated quality rule that runs on IR, frames or audio.
- **Frame sheet:** one image of sampled frames from each scene, labeled with timestamps.

## Requirements

### R1 Deterministic time model
**User story:** As an agent, I want every frame to be a pure function of the composition and the time, so that renders are reproducible, seekable and cacheable.
1. THE engine SHALL evaluate the frame at any time t without evaluating earlier frames. Simulations are the exception: they SHALL restart from the nearest checkpoint at or before t.
2. WHEN the same IR is rendered twice with the same package versions, backend and JS engine, THE engine SHALL produce byte-identical frames.
3. THE engine SHALL provide keyframes, tweens, cubic-bezier and named easings, closed-form springs, staggers, sequences, loops, holds, nested compositions with time remapping, and speed ramps.
4. THE engine SHALL provide randomness seeded by the composition seed, the node id and the property, so that adding a node does not change any other node's randomness.
5. IF code that evaluates or draws frames reads the wall clock or unseeded randomness, THEN the test suite SHALL fail.

### R2 Scene graph and properties
**User story:** As an agent, I want named nodes with animatable properties, so that I can build and change scenes by referring to things by name.
1. THE scene graph SHALL support groups, shapes (rect, ellipse, polygon, star, path), text, images, video, math, code, charts, particles, captions, cameras (2D and 2.5D parallax), masks and mattes, adjustment layers, nested compositions, 3D layers and web layers.
2. EVERY node SHALL have a stable id that agents can reference by name. An anonymous node SHALL get an id derived from its path.
3. THE engine SHALL animate transform, opacity, fill, stroke (width, dash, trim), blur, shadow, blend mode, filters and visibility windows.
4. THE engine SHALL support expressions: pure functions of time, properties, anchors and seeded randomness.

### R3 Rendering backends and parity
**User story:** As a creator, I want the live preview and the final render to look the same, so that what I approve is what ships.
1. THE renderer SHALL draw with CanvasKit in Node (CPU raster) and in browsers (WebGL2 and CPU raster).
2. WHEN a frame is drawn by the Node raster backend and by the browser CPU raster backend, THE bytes SHALL be identical. WHEN it is drawn by the WebGL2 backend, THE frame SHALL match the Node frame with an SSIM of at least 0.998. (T5 measured a minimum of 0.9992 across 3 reference scenes on NVIDIA, Intel and SwiftShader WebGL.)
3. THE renderer SHALL report the time per frame and the peak memory of every render.
4. THE renderer SHALL render frame ranges in parallel worker threads and join them without visible seams.

### R4 Encoding and outputs
**User story:** As a creator, I want every common delivery format, so that one composition serves every platform.
1. THE offline renderer SHALL output MP4 (H.264 and HEVC), WebM (VP9 with alpha), AV1, ProRes, GIF and PNG sequences, with audio muxed in.
2. WHEN a hardware encoder is available, THE renderer SHALL offer it, and SHALL fall back to software encoding if it fails.
3. THE browser SHALL export MP4 through WebCodecs.
4. THE renderer SHALL offer presets for 9:16, 1:1, 4:5 and 16:9 at common sizes and frame rates.

### R5 Text and typography
**User story:** As a creator, I want excellent type in every script, including Arabic, so that lessons and posts work in English, French and Arabic.
1. THE engine SHALL shape text in any script its fonts support, including Arabic with correct joining, and SHALL lay out mixed-direction lines correctly.
2. THE engine SHALL animate text by grapheme cluster, word or line. IF a script joins its letters, as Arabic does, THEN per-letter effects SHALL reveal through masks over one shaped run instead of splitting the run.
3. THE engine SHALL support OpenType features, variable font axes as animatable properties, auto-fit to a box, and text on a path.
4. IF a glyph is missing from every font in the fallback chain, THEN a check SHALL report the text and the node id.

### R6 Layout
**User story:** As an agent, I want to place things by relation instead of by pixel, so that small models produce clean layouts.
1. THE engine SHALL lay out nodes with flexbox, grids, absolute positions and relations: below, above, left of, right of, align, center, inside and aspect.
2. THE engine SHALL keep flagged nodes inside the safe zones of the chosen platform format.
3. WHEN flagged nodes overlap, THE layout pass SHALL move them apart by the smallest move. IF overlap remains, THEN a check SHALL report it.

### R7 Vector graphics and effects
1. THE engine SHALL support path booleans, trim paths, morphing between arbitrary paths, SVG import and Lottie playback.
2. THE engine SHALL run custom shader effects and transitions, with built-ins for grain, vignette, blur, glow, color grading with LUTs, and chroma key.
3. THE engine SHALL support masks, track mattes and blend modes.

### R8 Math pack
**User story:** As an educator, I want equations that morph term by term and geometry that builds itself, so that I can explain math visually.
1. THE math pack SHALL turn TeX into paths with named terms.
2. WHEN two equations share named terms, THE pack SHALL morph the matching terms into each other and fade or scale the rest.
3. THE pack SHALL provide geometry constructions (points, lines, circles, arcs, polygons, angles, intersections, perpendiculars, midpoints) with labels kept clear of other marks. It SHALL also provide function and parametric plots, implicit curves, vector fields, axes, grids and number lines.

### R9 Physics pack
1. THE physics pack SHALL simulate rigid bodies, particles, springs, pendulums, orbits, waves, optical rays and fields deterministically.
2. WHEN a simulation is seeked to t, THE pack SHALL produce the same state as continuous playback to t.

### R10 Other packs
1. **Code:** syntax highlighting for common languages, line focus, animated diffs between code versions, terminal session playback, and editor and file-tree frames.
2. **Data:** scales, axes, bar, line, area, scatter, pie and stacked charts, keyed enter, update and exit transitions, number tickers, map projections and timelines.
3. **Diagram:** nodes and edges with automatic layout, routed edges and animated flow.
4. **UI:** generic device and window frames, cursor paths, clicks, typing, scrolling and zooms on actions.
5. **Kinetic type and formats:** social formats with safe zones, hooks, progress bars, captions and end cards.
6. **3D:** a three.js layer driven by the composition clock.
7. **Web:** any HTML page that exposes a seek function, captured frame by frame, plus an adapter for HyperFrames compositions.

### R11 Themes and styles
**User story:** As a creator, I want to pick any look, or let the model design one, so that the same engine fits a terminal demo, a warm editorial explainer or a chalkboard lesson.
1. THE themes package SHALL define a theme schema covering color roles (OKLCH with fallbacks), type, shape, texture, motion language (easings, springs, durations, stagger, overshoot), sound palette and caption style.
2. THE package SHALL ship at least ten distinct built-in themes, including terminal, clay, swiss, blueprint, chalk, noir, newsroom, playful, scientific and paper.
3. WHEN given a brief, or a reference image or video, THE theme generator SHALL produce a valid theme.
4. THE package SHALL check text contrast against WCAG AA and report failures.
5. EVERY pack SHALL take its look from the active theme, so that any topic renders in any style.

### R12 Media and editing
1. THE media package SHALL decode video frame-accurately in Node and in browsers, and cache decoded frames.
2. THE package SHALL trim, cut, split, join, change speed, reverse, freeze, crop and reframe (including 16:9 to 9:16 around a subject), remove silences, and cut by transcript.
3. THE package SHALL apply transitions, LUTs, chroma key, picture-in-picture and split screens.

### R13 Audio
**User story:** As a creator, I want sound designed in code and mixed to platform loudness, so that videos sound finished without a separate editor.
1. THE audio package SHALL mix voices, samples, synthesized sounds and music in one deterministic graph, shared by Node and browsers.
2. THE package SHALL synthesize sound effects from code (whoosh, pop, click, tick, riser, impact, chime, typing), with a sound palette per theme.
3. WHEN voice is present, THE mixer SHALL duck the music under it, and SHALL never raise the music above its base level.
4. THE package SHALL measure integrated loudness per EBU R128 (ITU-R BS.1770), normalize to a platform target within 0.5 LU, and limit true peaks.
5. THE package SHALL detect onsets and tempo, and expose beats as anchors.

### R14 Speech, anchors and captions
**User story:** As an agent, I want to write narration with cues instead of timestamps, so that visuals stay on the right word whatever the voice, language or speed.
1. THE speech package SHALL parse cue scripts into narration, cues, pauses, markers, speaker turns and voice directions, and SHALL print them back without loss.
2. WHEN narration is synthesized, THE package SHALL resolve every cue, using word timings from the voice provider, to the start of the word after it, the end of the word before it, or an offset from either.
3. IF the provider returns no word timings, THEN THE package SHALL derive them by transcribing the generated audio.
4. WHEN the voice, language or speed changes, THE package SHALL synthesize again and re-resolve the anchors, keeping every cue, its order and its target.
5. THE package SHALL build captions from word timings within limits on line length, line count and duration. Captions SHALL handle right-to-left text and be available burned in and as SRT, VTT and ASS.
6. THE Neurawaves adapter SHALL call the API only from a server or the local CLI using a key, never from browser code.

### R15 Live mode (SALT)
**User story:** As a learner, I want a voice tutor that draws as it speaks and stops when I interrupt, so that the lesson feels live.
1. WHEN the viewer speaks or types, THE live runtime SHALL stream the model's reply, split it into sentences and cues, request speech sentence by sentence with at least two sentences of look-ahead, and fire each cue on its word.
2. THE runtime SHALL start preparing a cue's assets as soon as the cue is parsed. IF an asset is not ready at its anchor, THEN the runtime SHALL hold the narration at the next sentence boundary instead of drifting out of sync.
3. WHEN the viewer interrupts, THE runtime SHALL fade speech out within 100 ms, cancel the queued speech and cues, keep the scene, and tell the model at which word it was interrupted.
4. THE runtime SHALL bind live values to nodes, so that the screen shows exact values while the speech stays qualitative.
5. THE runtime SHALL record a live session as IR and audio that the offline renderer can render.
6. THE runtime SHALL report the time to first audio and the cue timing error of every turn. Targets: first audio within 1.2 s of the end of speech at p50, and cue error within 50 ms at p95.
7. THE live runtime SHALL offer two engines behind one interface. The **Omni engine** runs its own cascade (VAD, transcription, model, speech per sentence) and fires cues from speech word timings. The **hosted agent engine** lets a hosted voice-agent platform run speech recognition, turn-taking, barge-in, speech and tool execution, while Omni supplies the model through its own OpenAI-compatible chat-completions endpoint.
8. WHERE the hosted agent engine is selected, THE endpoint SHALL:
   - call the configured model (Muse Ember by default) with the scene summary and, when useful, canvas or camera snapshots;
   - strip cues from the text it returns to the platform, and deliver them to the browser keyed by the session;
   - expose canvas actions and scene queries as client tools.
   THE browser SHALL fire each cue when the agent's transcript, which streams paced to audio playback, reaches the cue's anchor word.
9. THE vendor behind a hosted agent engine SHALL be configured, not named in this repo: its API base URL and key live in configuration or in the private bridge, and the browser talks to it through the generic LiveKit client and protocol code.

### R16 Quality checks
**User story:** As an agent, I want the engine to tell me what is wrong with my video, with times and fixes, so that I can repair it before a person sees it.
1. THE qa package SHALL check for overlaps, clipping, safe zones, minimum text size per format, text contrast, flashing (no more than three flashes per second), dead time, rhythm against beats, caption collisions, loudness and true peak, A/V sync, missing glyphs, mixed-direction errors and determinism.
2. EVERY check SHALL report an id, a severity, a time range, node ids, a message, a fix hint and a doc link.
3. THE package SHALL produce a frame sheet per scene.
4. THE package SHALL flag motion clichés (random particle bursts, heavy glow, lens flares, RGB split, constant shake, bounce everywhere, 3D spins with no purpose) as warnings that can be overridden.
5. THE package SHALL send frame sheets or a render to a multimodal model with a rubric, and return the issues it finds as timed JSON.

### R17 Agent surface
**User story:** As a coding agent, I want a small, well-documented surface that reveals detail only when I ask, so that I spend context on the work, not on the manual.
1. THE `omni` CLI SHALL cover init, docs, brief, storyboard, stills, preview, render, check, sheet, inspect, why, voice, captions, edit, record, publish, theme, pack, new, bench, eval and doctor.
2. THE MCP server SHALL expose at most ten tools and load documentation on demand.
3. THE docs SHALL start from a one-page index. Each topic page SHALL stay under about 150 lines, and every error code SHALL link to its fix.
4. `omni inspect --at <t>` SHALL print the scene tree with resolved values as text, and `omni why <id> --at <t>` SHALL explain a node's position and visibility.
5. THE brief schema SHALL cover role, objective, format, story, art direction, motion language, banned clichés, technical constraints and the QA loop, and `omni brief check` SHALL flag missing layers.
6. THE CLI SHALL estimate the cost of paid or heavy steps (speech characters, model tokens, render time) before running them, and SHALL require confirmation above a threshold.
7. THE CLI SHALL cache speech, shaped text, math paths, decoded media and rendered chunks by content hash.
8. `omni new <kind> <name>` SHALL scaffold a verb, node type, effect, transition, check, theme, sound preset or pack, with a passing test.

### R18 Declarative scenes
1. THE scene package SHALL define a JSON scene format, with a published JSON Schema, that compiles to the same IR as the TypeScript API.
2. THE format SHALL include a safe expression language with no access to JavaScript evaluation.
3. WHEN a scene is invalid, THE compiler SHALL return every error with its JSON path and a fix hint.

### R19 Model adapters
1. THE llm package SHALL stream from Cloudflare Workers AI (binding and REST), OpenRouter, Meta's API, Anthropic, any OpenAI-compatible endpoint (including local servers), and a scripted fake.
2. THE package SHALL pass image, audio and video input where the provider supports it, and SHALL report each provider's capabilities.

### R20 Desktop
**User story:** As a product team, I want the agent to drive an app, record it and edit the recording, so that product demos make themselves.
1. THE desktop module SHALL record the screen through OBS (websocket) or the ScreenCast portal, with the cursor recorded as a separate track.
2. THE module SHALL act through files, app launch, D-Bus, keyboard shortcuts and pointer input via the RemoteDesktop portal, the accessibility tree, and finally screenshots read by a model, in that order of preference.
3. THE module SHALL log every action with its time, target bounds and description before executing it.
4. THE module SHALL refuse to act on password fields or on Kiro Crew's dashboard, and SHALL blur password fields in recordings.
5. THE module SHALL turn a recording and its action log into an edited video, with zooms on actions, a smoothed cursor, click marks, keystroke overlays and narration timed to the actions.

### R21 Social
**User story:** As a creator, I want topic research, drafting, auditing and posting in one place, with my approval before anything goes out.
1. THE radar SHALL pull items by topic from Tavily search (domain filters, date ranges, news mode), Bluesky, Hacker News, RSS and YouTube search, and from X when the owner enables it with a budget.
2. THE radar SHALL deduplicate, cluster and score items by recency, velocity and relevance.
3. THE writer SHALL draft cue scripts and post copy by format, audience, style, length and language, citing sources.
4. THE auditor SHALL check each factual claim against a source, and SHALL check platform rules, AI-content labels, the content word-list and the owner's style rules.
5. THE publisher SHALL post to X, LinkedIn and Bluesky, and to YouTube, TikTok and Instagram within their limits for unaudited apps, from an approval queue, keeping an audit log.
6. THE publisher SHALL refuse identical or near-identical posts across accounts on the same platform.

### R22 Studio app
1. THE studio SHALL run on Cloudflare Workers with a login for judges, live lessons, a player with a timeline and inspector, a render library, a theme gallery, a benchmarks page and MP4 export.
2. THE studio SHALL enforce the spend cap (D7) and per-session limits on the server.
3. THE studio's browser bundle SHALL contain no secrets and never name the company behind Neurawaves. CI SHALL check both.

### R23 Kiro Crew app
1. THE Crew app SHALL provide pages (calendar, approval queue, renders, radar digest, live sessions), crons (daily radar, scheduled posts), agents (writer, auditor, producer, publisher), a skill and Omni's MCP tools, following the Crew App Kit.

### R24 Performance and benchmarks
1. THE bench harness SHALL render a reference suite in Omni, Remotion and HyperFrames (and Motion Canvas where feasible) from identical briefs, recording wall time, frames per second, peak memory and output size on the dev machine.
2. THE results SHALL be published in `bench/RESULTS.md`, including the axes where Omni loses.

### R25 Agent evals
1. THE eval harness SHALL run a task set across topics and styles on several models and efforts, recording pass rate, failed checks, documentation tokens read, time and cost.
2. Targets: Opus 5.5 and Sonnet 5.5 pass at least 90% of tasks; Haiku 5.5, GPT-5.6 Luna and Muse Ember at least 70%; a 3B model at least 40%. Misses are recorded and drive changes to the docs and API.

### R26 Security and privacy
1. Keys SHALL live only in Worker secrets or the user's environment, and CI SHALL scan for secrets.
2. OAuth tokens SHALL be encrypted at rest.
3. Spoken text SHALL pass the content word-list guard, and real people's voices SHALL NOT be cloned.

### R27 Accessibility
1. Social exports SHALL include captions by default.
2. The studio UI SHALL meet WCAG 2.2 AA, support right-to-left layout and honor reduced-motion settings.

### R28 Licensing
1. Every dependency SHALL carry a license allowed by `.kiro/steering/tech.md` and SHALL be listed in `THIRD_PARTY_LICENSES.md`.

### R29 Kiro usage
1. The repo SHALL contain this spec, the steering files, Kiro hooks, a property test for every correctness property in the design, an MCP server, a Kiro power and the Crew app. The write-up SHALL describe how each was used.
