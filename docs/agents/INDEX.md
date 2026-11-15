# Omni topic docs for agents

Short pages, one topic each. Read only the ones your task needs.

| Topic | Page | Covers |
|---|---|---|
| Core | [core.md](core.md) | Build approach, IR, transforms, built-in node types, animation, time ops, anchors, expressions, drivers, rng, evaluate and FrameState, hashing, the node-type registry, the purity guard |
| Render | [render.md](render.md) | CanvasKit loading, backends, drawing rules (clips, layers, blend modes, gradients, strokes, trims, images), frame hashes, the layer cache, codecs and hardware fallback, audio mux, parallel chunks, presets, measurements, `omni render` |
| Text | [text.md](text.md) | The `text` node, curated OFL fonts and the manifest, fallback chains, style tokens, spans, kinetic units (graphemes, words, lines), cluster-safe mask reveals for Arabic and other joined scripts, auto-fit, text on a path, variable axes, missing-glyph checks, `measureText`, the paragraph cache, Chromium parity |
| Errors | [errors.md](errors.md) | Every `OMNI_*` error code with its fix |

Package READMEs: [`packages/core`](../../packages/core/README.md), [`packages/render`](../../packages/render/README.md), [`packages/agent`](../../packages/agent/README.md). Reference scenes: [`examples`](../../examples/README.md).
