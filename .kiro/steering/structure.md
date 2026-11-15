---
inclusion: always
name: structure
description: Where code goes in the Omni monorepo and how packages may depend on each other
---

# Structure

```
packages/
  core      IR, time, properties, anchors, rng, scene graph, evaluate(t)
  render    CanvasKit backends, draw(frame), frame hashing, encoders, parallel render
  text      fonts, paragraphs, shaping, kinetic units, auto-fit
  layout    flexbox, relations, safe zones, collision pass
  vector    paths, morph, trim, booleans, SVG, Lottie, shader effects, masks
  math      TeX to paths, term morphs, geometry, plots
  physics   deterministic simulations with checkpoints
  media     images, video decode and seek, editing operations
  audio     DSP graph, synth, mixing, ducking, loudness, beats
  speech    cue scripts, anchors, voice and transcription providers, captions, re-voicing
  scene     declarative JSON scenes and the safe expression language
  themes    theme schema, built-in themes, theme generator
  qa        checks, frame sheets, cliché lint, model review
  llm       model adapters and streaming
  live      live runtime: streaming cues, scheduling, barge-in, recording
  agent     omni CLI, MCP server, docs index, briefs, scaffolds, cache
  desktop   screen recording, action log, desktop control, auto-zoom edit
  social    radar, writer, auditor, publisher
  packs/    code, data, diagram, ui, kinetic, formats, three, web
apps/
  studio    Cloudflare Worker and web UI: live lessons, preview, library, export
bench/      benchmarks against other engines
evals/      agent evals across models and efforts
examples/   reference compositions by topic and style
docs/       agents/ (index and topic pages), progress/, decisions/, research/
```

## Dependency direction
- Lower layers never import higher ones, and there are no cycles. The layers, from the bottom: `core`; `render`, `text`, `layout`, `vector`; `math`, `physics`, `media`, `audio`, `themes`, `packs/*`; `speech`, `scene`, `qa`, `llm`; `live`, `agent`; `desktop`, `social`, `apps/studio`, `bench`, `evals`.
- Packs never import each other.
- Only `agent`, `desktop`, `social`, `llm`, `apps/studio`, `bench`, `evals` and the Node-only entry of `speech` (its Neurawaves adapter) touch the network or spawn processes, apart from ffmpeg and font loading.

## Conventions
- Each package's public API is its `src/index.ts`; everything else is internal.
- One concept per file. Split any file that grows past about 400 lines.
- Tests sit beside the code: `*.test.ts`, property tests in `*.prop.test.ts`, golden frame hashes in `test/golden/`.
- Each package has a `README.md` of at most one page: purpose, an API sketch, and links to topic docs.
- Agent-facing topic docs live in `docs/agents/<topic>.md`, each at most about 150 lines, all linked from `docs/agents/INDEX.md`.
- Error codes are `OMNI_<AREA>_<NAME>`. Each one has a fix hint and an anchor in `docs/agents/errors.md`.
- Package names are `@omni/<name>`, and packs are `@omni/pack-<name>`.
