# API reference

Generated from TSDoc comments by TypeDoc (`pnpm docs:api`). Not required reading: start from [docs/agents/INDEX.md](../agents/INDEX.md), and open a page here only when you need a signature. From a shell: `omni docs api <package>`; over MCP: `omni_docs` with `topic: "api/<package>"`.

| Package | Page | What it is |
|---|---|---|
| `@omni/acp` | [acp.md](acp.md) | Coding agents as Omni's model over the Agent Client Protocol: an ACP client, an @omni/llm provider with one primed session, an OpenAI-compatible server on 127.0.0.1, and helpers for kiro-cli acp |
| `@omni/agent` | [agent.md](agent.md) | Omni agent surface: the omni CLI and its command framework, the docs index, scaffolds and the MCP server |
| `@omni/audio` | [audio.md](audio.md) | Omni audio: the audio graph, a pure TypeScript DSP shared by Node and AudioWorklets, synthesis, mixing, ducking, loudness and beats |
| `@omni/core` | [core.md](core.md) | Omni core: IR, time model, properties, anchors, seeded randomness and evaluate(ir, t) |
| `@omni/layout` | [layout.md](layout.md) | Omni layout: flex containers (Yoga), relations solved as constraints (kiwi.js), format safe zones, a collision pass, layout caching and a layout report |
| `@omni/live` | [live.md](live.md) | Omni live mode (SALT): a voice tutor that draws as it speaks. The LiveEngine interface, the Omni engine (streamed cue scripts, speech per sentence with look-ahead, an audio-clock scheduler, readiness, barge-in, drivers, metrics and recording), a fetch-based speech client and handler, and voice activity detection |
| `@omni/llm` | [llm.md](llm.md) | Omni model adapters: streaming and complete calls over Workers AI, OpenRouter, Meta, Anthropic and OpenAI-compatible endpoints, a scripted fake, price tables, an OpenAI-compatible chat-completions handler and a model-backed re-voicing translator |
| `@omni/math` | [math.md](math.md) | Omni math: TeX to paths through MathJax with term morphs, geometry as a construction graph with labels, and plots (axes, grids, number lines, function, parametric and implicit curves, vector fields) |
| `@omni/parity` | [parity.md](parity.md) | Omni parity harness (dev only): SSIM, a DevTools client for one headless Chromium, a 127.0.0.1 static server and page bundling |
| `@omni/player` | [player.md](player.md) | Omni player: plays compositions in browsers (play, pause, seek, scrub, loop, rate) at requestAnimationFrame, with time from a clock such as an AudioContext |
| `@omni/render` | [render.md](render.md) | Omni render: CanvasKit backends (Node raster, browser WebGL2 and CPU raster), draw(frame), frame hashes, layer caching, ffmpeg and WebCodecs encoders and parallel rendering |
| `@omni/scene` | [scene.md](scene.md) | Omni scenes: declarative JSON scenes that compile to the IR, and the safe expression language |
| `@omni/speech` | [speech.md](speech.md) | Omni speech: cue scripts, word anchors, voice and transcription providers (Neurawaves and a fake), captions, re-voicing and the spoken-text guard |
| `@omni/text` | [text.md](text.md) | Omni text: curated OFL fonts, CanvasKit paragraphs, style tokens, kinetic units, cluster-safe reveals, auto-fit, text on a path, variable axes and missing-glyph checks |
| `@omni/themes` | [themes.md](themes.md) | Omni themes: the theme token schema, ten built-in looks, WCAG contrast checks and repair, a registry that hands tokens to every pack, CSS variables for the studio, and a theme generator (from a brief or a reference image) |
| `@omni/vector` | [vector.md](vector.md) | Omni vector: path booleans and morphs, SVG import, Lottie through Skottie, SkSL effects, masks and mattes, transitions, adjustment layers and the inline raw draw node |
