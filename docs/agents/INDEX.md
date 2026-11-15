# Omni topic docs for agents

Short pages, one topic each. Read only the ones your task needs.

| Topic | Page | Covers |
|---|---|---|
| Core | [core.md](core.md) | Build approach, IR, transforms, built-in node types, animation, time ops, anchors, expressions, drivers, rng, evaluate and FrameState, hashing, the node-type registry, the purity guard |
| Render | [render.md](render.md) | CanvasKit loading, backends, drawing rules (clips, layers, blend modes, gradients, strokes, trims, images), frame hashes, the layer cache, codecs and hardware fallback, audio mux, parallel chunks, presets, measurements, `omni render` |
| Player | [player.md](player.md) | `@omni/player` in browsers: play, pause, seek, scrub, loop, rate, events, drawing at requestAnimationFrame with time from a clock, `audioContextClock` for live mode; browser backends, MP4 export and parity are in [render.md](render.md#browser) |
| Text | [text.md](text.md) | The `text` node, curated OFL fonts and the manifest, fallback chains, style tokens, spans, kinetic units (graphemes, words, lines), cluster-safe mask reveals for Arabic and other joined scripts, auto-fit, text on a path, variable axes, missing-glyph checks, `measureText`, the paragraph cache, Chromium parity |
| Layout | [layout.md](layout.md) | Layout by relation: below, above, leftOf, rightOf, alignX, alignY, centerIn, inside, aspect, margins and strengths; raw positions and fixed or flexible sizes; row, column, stack and grid containers (Yoga); safe-zone presets for 9:16, 1:1, 4:5 and 16:9 with sources; `safe` and `avoid`, the collision pass; `layoutReport` and `layoutIssues`; the layout cache and the core layout hook |
| Audio | [audio.md](audio.md) | The audio graph in `Composition.audio`, node kinds, parameter automation and anchors, synth recipes, presets and palettes, mixing, ducking, the true-peak limiter, loudness and platform targets, beats as anchors, WAV files, the AudioWorklet processor, `omni render` with audio |
| Speech | [speech.md](speech.md) | Cue-script syntax (cues, `@end`, offsets, `~` spans, markers, pauses, directions, speaker turns, escapes), positioned parse errors and the canonical printer, narration with providers (the Neurawaves adapter, the fake provider), English, French and Arabic normalization, Needleman-Wunsch alignment, cue and word anchors, voice clips, transcription fallback, re-voicing, captions (SRT, VTT, ASS and the `captions` node), the spoken-text guard, `omni voice` and `omni captions` |
| Scene | [scene.md](scene.md) | JSON scenes that mirror the TS builders: scene fields, nodes from the registry, stagger, sequence and nest items, animation objects, the safe expression language (operators, variables, whitelisted functions, seeded rng and noise), audio and narrations, `compileScene` errors with JSON paths, `omni scene check`, `omni render scene.json`, the schema |
| Errors | [errors.md](errors.md) | Every `OMNI_*` error code with its fix |

Package READMEs: [`packages/core`](../../packages/core/README.md), [`packages/render`](../../packages/render/README.md), [`packages/agent`](../../packages/agent/README.md), [`packages/scene`](../../packages/scene/README.md). Reference scenes: [`examples`](../../examples/README.md).
