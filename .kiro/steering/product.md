---

inclusion: always
name: product
description: What Omni is, who it serves, and the product rules every change must respect
---

# Product

Omni is a general-purpose engine and kit for programmatic motion graphics, video and audio, built to succeed Remotion and HyperFrames. Coding agents are its primary users. The people those agents work for are creators, educators and product teams, and Neurawaves customers.

Both modes share one engine and one file format:

- **Rendered (ALIVE):** compositions render to frame-accurate video files.
- **Live (SALT):** a voice agent performs a lesson on a canvas, and each visual fires on its spoken word. Viewers can interrupt, and a live session can be rendered to video afterward.

## Principles

- **Deterministic by construction.** A frame is a pure function of the composition and the time.
- **Anchored timing.** Visuals pin to words, beats and markers, not to hand-computed seconds.
- **Any topic, any style.** Topics come from packs and looks come from themes. The core hard-codes neither.
- **Text before pixels.** Every state can be inspected as text. Screenshots are the last resort.
- **Progressive disclosure.** An agent starts from a one-page index and loads one topic at a time.
- **Two levels.** A semantic level that a small model can drive, and a raw drawing level that never holds back a strong model.
- **Honest numbers.** Benchmarks and evals are published, including the axes where Omni loses.

## Rules

- Voices, transcription and voice design come from the Neurawaves API, called server-side. The company behind it is never named anywhere in this repo or its outputs.
- No real person's voice is cloned. Text spoken by any voice passes the content word-list guard.
- Nothing is posted to a social account without a recorded human approval, unless the owner turned on auto-posting for that account.
- For X and Reddit, the radar keeps only titles, snippets, dates and links from search results. Full text comes only from sources that allow it.
- Themes, examples and the demo use no third-party logos or trademarked names. A theme inspired by a brand gets a neutral name.

## Non-goals

- Generating footage with a video model. Omni composes; generated clips are just assets.
- A no-code visual animation builder.
- Running Remotion or HyperFrames code unchanged. The web layer and a HyperFrames composition adapter cover migration.
