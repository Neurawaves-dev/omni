# Omni

Omni turns code into video, audio and live voice lessons. Coding agents write a scene in TypeScript or JSON, check it as text, and render frame-accurate files. The same scene can also be taught live by a voice agent, with each visual landing on the word that names it.

Open source under Apache-2.0, by Neurawaves. Status: pre-alpha, built for Kiroween 2026 (Frankenstein category). The rendered mode is called ALIVE and the live mode SALT.

![Nine frames of the quadratic formula derivation, on a chalkboard theme](examples/gallery/quadratic/sheet.png)

## Quick start

Needs Node 22.18 or newer, pnpm 11 and ffmpeg on your PATH. These steps were run from a fresh `git clone` on 2026-11-19 (Linux, Node 26.8, ffmpeg n9.0.1).

```sh
pnpm install                  # about 2 min on a cold store, over the network
pnpm omni doctor              # Node, ffmpeg, encoders, CanvasKit, fonts, browser (2 s)
pnpm omni render examples/gallery/kinetic-title/scene.ts -o out/kinetic-title.mp4 --workers 1
```

The render writes a 16 s, 1920x1080, 30 fps H.264 file with AAC audio. It took 8 s of rendering and 11 s of wall time, with the output folder created for you.

Then look at a scene the way an agent does, as text and as one picture:

```sh
pnpm omni check examples/gallery/kinetic-title/scene.ts      # compile, validate, theme, glyphs, layout
pnpm omni sheet examples/gallery/kinetic-title/scene.ts -o out/sheet.png   # nine labeled frames
pnpm omni docs                                               # the one-page index agents start from
```

To drive Omni from an agent:

```sh
pnpm omni:link        # writes an `omni` launcher into ~/.local/bin (OMNI_BIN_DIR=... picks another folder)
omni mcp              # the MCP server over stdio: ten tools, started from your project folder
```

In Kiro, open Powers, choose Add Custom Power, import `kiro/power-omni`, and mention a keyword such as "render the scene". See [docs/kiro.md](docs/kiro.md) for the spec, steering, four hooks and the power.

To run the studio on your machine, with a fake model and a fake voice, nothing deployed:

```sh
pnpm -F @omni/studio dev:fake     # builds the page, serves 127.0.0.1:8788, prints the sign-in
```

Steps that need the owner:
- **Real voices.** `omni voice` and live lessons with a real voice call the Neurawaves API with a developer key in `NEURAWAVES_API_KEY`. The developer-key work is finished in the Neurawaves repository and not deployed. Without a key, narrated examples use the committed fake voice (formant speech, nobody's voice).
- **The hosted studio.** Deploying to Cloudflare, creating the judge accounts and setting the secrets are in [apps/studio/RUNBOOK.md](apps/studio/RUNBOOK.md). Until then the studio runs locally with `dev:fake`.

## What it does

**Rendered mode (ALIVE).** Write a composition in TypeScript or JSON, or narrate a script with cues. Every frame is a pure function of the composition and the time, so renders repeat byte for byte. Omni draws with CanvasKit directly and pipes the pixels to ffmpeg. Output formats are H.264, HEVC, VP9, AV1, ProRes, GIF and PNG sequences, with alpha in VP9, ProRes and PNG ([docs/agents/render.md](docs/agents/render.md)).

**Live mode (SALT).** A voice agent teaches a lesson on a canvas and fires each visual from its own words. You can interrupt it, and a live session can be rendered to a video afterward.

**Live generative motion.** The model does not pick from pre-made visuals: it writes them. Cue verbs let it draw function plots whose values tween or flow forever (a travelling wave), TeX equations, any SVG path, arrows, rings, ripples, bar charts, counters, tinted cards and kinetic labels, and move a camera, all while it speaks. Every cue is a timed JSON mutation, so the session log replays to the same frames and renders to a video. Any coding-agent harness that speaks the Agent Client Protocol can drive it with tools (Kiro with `kiro-cli acp`, OpenCode with `opencode acp`, Claude Code through its ACP adapter, and others): in [examples/live-agent](examples/live-agent/README.md), Claude Haiku 5.5 over ACP gets the episode's knowledge before the first message, and on the word "Go" narrates and draws a whole explainer with its tools (`speak`, `look`). A scripted viewer interrupts with a spoken question. It streams to a realtime transcription model as it is spoken; the model's speech detection cuts the agent off, its turn detection decides when the question has ended, and the committed text goes to the agent.

**Omni needs a model to write.** Rendering is offline and needs no model or key. Everything that writes (live narration and visuals, storyboards, generated themes) needs one: a paid API key or a model on your own machine. `@omni/llm` has 16 presets ([docs/agents/llm.md](docs/agents/llm.md#bring-your-own-model)): local servers (Ollama, LM Studio, llama.cpp, vLLM), cloud keys (OpenAI, Anthropic, Gemini, Groq, Mistral, DeepSeek, OpenRouter, Together, xAI, Workers AI), any OpenAI-compatible URL, and coding agents over ACP through `@omni/acp`, which also serves an agent as an OpenAI-compatible endpoint on 127.0.0.1 (`omni-acp serve -- opencode acp`). The CLI takes them as `--provider <preset>`; the environment as `OMNI_MODEL_PRESET` and `OMNI_MODEL`.

**How live is live.** It depends on how fast the model writes. A voice speaks about 15 characters a second and cue markup roughly doubles what the model must write. Measured over ACP through one harness, with the same prompt for every model at its default effort, three sections of the same episode each (`examples/live-agent/bench.ts`, 2026-11-18):

| Model | Writes faster than speech | First text | Cues that ran |
|---|---|---|---|
| Claude Haiku 5.5 | 6.2 times | 1.5 s | 25 of 25 |
| Qwen3 Coder Next | 5.2 times | 1.1 s | 14 of 23 |
| GPT 5.6 Luna | 3.1 times | 3.2 s | 25 of 25 |
| MiniMax M2.5 | 2.3 times | 4.4 s | 21 of 21 |
| DeepSeek V3.2 | 1.6 times | 2.0 s | 29 of 29 |
| Claude Opus 5.5 | 1.1 times | 15.5 s | 45 of 45 |
| Claude Sonnet 5.5 | 0.7 times | 27.1 s | 38 of 43 |

Medians of three sections, at each model's default effort in that harness. For the larger models nearly all the wait comes before any text arrives, which looks like reasoning time; a lower `--effort` was not measured. In the recorded episode (take 11), 67 cues fired with none dropped, within 2 ms of their word at p95, and Haiku's first word was heard 6.2 s after "Go". The viewer's question was transcribed while it was spoken, and the final text was ready 0.81 s after the question ended (take 5, with one file transcription after the question, waited 3.2 s on a slow network). The spoken answer started 6.7 s after the question ended. The showreel and the film cut 4.5 s of that wait and say so on screen; the episode keeps it.

Both modes share one IR and one drawing path. Topics come from packs and looks come from ten built-in themes (clay, chalk, paper, swiss, terminal, blueprint, noir, newsroom, playful, scientific) that pass WCAG AA contrast. What exists today:

| Area | Package | What it does |
|---|---|---|
| Core and render | `core`, `render`, `player` | IR, time, anchors, seeded randomness; Node and browser backends; frame hashes; parallel renders |
| Text | `text` | HarfBuzz and ICU shaping through CanvasKit; English, French and Arabic; mask reveals that keep Arabic letters joined |
| Layout | `layout` | Placement by relation (below, centerIn, inside, aspect); safe zones for 9:16, 1:1, 4:5, 16:9 |
| Vector and effects | `vector` | Path morphs and booleans, SVG, Lottie, grain, glow, LUT, masks, transitions |
| Math | `math` | TeX to outlines (MathJax 4), term-by-term morphs, geometry constructions, plots |
| Audio | `audio` | Synthesis, mixing, ducking, true-peak limiter, loudness to -14 LUFS, beat anchors |
| Speech | `speech` | Cue scripts, alignment to spoken words, captions (SRT, VTT, ASS), a spoken-text guard |
| Scenes and themes | `scene`, `themes` | JSON scenes with a sandboxed expression language; the theme token system and generator |
| Live | `live` | Streaming cues, scheduling on the audio clock, barge-in, recording, a hosted-agent engine |
| Agent surface | `agent` | The `omni` CLI (20 commands), the MCP server, briefs, storyboards, caches |
| Studio | `apps/studio` | A Cloudflare Worker and a Preact page: login, budget cap, live lessons, canvas, export |

## Gallery

Eight finished pieces, each in a different theme, made only with Omni's packs. No outside image, font, music or recording. Each folder has the scene, a brief that passes `omni brief check`, a README and a frame sheet. Full list with render commands: [examples/gallery/README.md](examples/gallery/README.md).

| Piece | Theme | Length |
|---|---|---|
| [quadratic](examples/gallery/quadratic/) | chalk | 39 s, narrated |
| [triangle-ar](examples/gallery/triangle-ar/) | paper | 33 s, narrated in Arabic, right to left |
| [kinetic-title](examples/gallery/kinetic-title/) | swiss | 16 s |
| [vertical-short](examples/gallery/vertical-short/) | playful | 21 s, 9:16 |
| [data-story](examples/gallery/data-story/) | newsroom | 22 s |
| [terminal-explainer](examples/gallery/terminal-explainer/) | terminal | 26 s |
| [blueprint-system](examples/gallery/blueprint-system/) | blueprint | 20 s |
| [sound-logo](examples/gallery/sound-logo/) | noir | 8 s, synthesized score |

![The Arabic triangle lesson on the paper theme](examples/gallery/triangle-ar/sheet.png)

Render times with one worker on an i7-10750H and CPU raster run from 7 s (kinetic-title) to 13 min 45 s (sound-logo). The theme grain costs about 0.9 s a frame at 1080p and is most of the slow cases. The demo film ([examples/film](examples/film/README.md), 2:55) and the showreel ([examples/showreel](examples/showreel/README.md)) are themselves Omni compositions: they nest the gallery pieces, the earlier demo's footage scenes and the recorded live episode at time offsets, so every frame is drawn, not filmed. The live episode they show is in [examples/live-agent](examples/live-agent/README.md).

## Live lessons and the studio

The studio ([apps/studio](apps/studio/README.md), [docs/agents/studio.md](docs/agents/studio.md)) signs judges in, holds every paid call under a spend ledger with a USD 50 cap for the whole studio and 10 per user, and runs lessons in English or Arabic on two engines: Omni's own, and a hosted voice-agent platform. It also has a canvas that plays five example scenes with a timeline, a theme switch and an inspector, exports MP4 in the browser, and keeps a library of renders. The first page load is 14.8 KB gzipped. The conductor's browser run passed 164 checks with no axe accessibility issues ([STATUS](docs/progress/STATUS.md), T23b).

Measured on the live runtime (headless Brave, scripted model, fake voice, [STATUS](docs/progress/STATUS.md) T21): first audio 376 ms at the median, cue error 4.0 ms at p95 over 13 cues, audio silent 85 ms after an interrupt. With a real voice the cue timing at p95 is 16 ms in English and 13 ms in Arabic after snapping to speech onsets; the detector that snaps is also the one that measures, so an independent check with ffmpeg is the more honest figure ([LOG](docs/progress/LOG.md), T7c). On the hosted engine, one real Arabic lesson fired 5 visuals from the tutor's own words, 122 ms after the phrase at the median and 263 ms at p95, over 52.5 s for USD 0.030 ([LOG](docs/progress/LOG.md), T21d).

## Compared with Remotion and HyperFrames

Remotion and HyperFrames render through a headless browser. Omni draws with CanvasKit directly, with no browser in the 2D render path. There is no head-to-head benchmark yet (it is task T31, not built), so this README makes no speed claim against either. These are the claims Omni can back from its own tests:

| Claim | Evidence |
|---|---|
| Same input, same bytes | Property test P1 at 200 or more runs; `spine/layout` and `spine/vector` rendered on 1 and 3 workers give identical `framemd5` (T2b); golden hashes for every gallery piece |
| JSON and TypeScript scenes agree | The JSON quadratic on 2 workers matches the TypeScript scene byte for byte on frames 900 to 902 (T34b) |
| Browser matches Node | Browser CPU raster is byte-identical on 11 of 11 and 12 of 12 sampled frames; WebGL SSIM minimum 0.9988 (T9, T10) |
| Arabic shaping matches Chromium | SSIM 0.9915 on a Naskh line, 0.9877 on a mixed line (T3) |
| Visuals pinned to words | Cue error 4.0 ms at p95 on the fake voice; cues are anchors, so changing the voice moves the picture |
| Memory | A 1080p reference scene peaks at 289 to 300 MB in Node plus 468 to 484 MB in ffmpeg on one worker (T2) |

Reference render of `examples/spine/shapes.ts` (300 frames, 1080p30, libx264, one worker): 29.0 to 31.7 frames per second; with two workers 39.4 to 42.2 ([STATUS](docs/progress/STATUS.md) measurements).

What Omni does not have yet:
- Remotion has a large React ecosystem. HyperFrames can capture any web page. Omni's web layer and a HyperFrames composition adapter are planned and not built.
- The packs for code, data, diagrams, UI, kinetic text, social formats, 3D and the web are planned. The gallery's data, terminal and diagram pieces use core, layout and vector directly.
- The desktop recorder, the social tools, the bench suite (T31) and the agent evals (T32) are planned.

## Disclosure of earlier work

Neurawaves, the owner's voice product, existed before the hackathon. Omni's code is new and lives in this repository. Voices, transcription and voice design reach Omni through the Neurawaves API, called from a server with a developer key. The developer-key feature (T28) was built in the Neurawaves repository during the hackathon. Details are in [docs/submission/writeup.md](docs/submission/writeup.md).

## Development

```sh
pnpm -r typecheck   # TypeScript 7 (tsc --noEmit) in every package
pnpm -r test        # Vitest with fast-check, at most 2 workers, one package at a time
pnpm lint           # Biome
pnpm check:licenses # writes THIRD_PARTY_LICENSES.md and fails on a disallowed license
pnpm docs:site      # builds out/docs-site/, the static docs
```

There is no build step. Every package exports its TypeScript source, and Node runs it directly with built-in type stripping, so source files use `.ts` in relative imports, `import type` for types, and only erasable syntax. See [docs/agents/core.md](docs/agents/core.md). Commit with `sh scripts/commit.sh -m "T<id>: ..."`.

Guide for agents: [AGENTS.md](AGENTS.md). Spec and design: `.kiro/specs/omni/`. Progress: [docs/progress/STATUS.md](docs/progress/STATUS.md).

## License

Apache-2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Dependency licenses are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
