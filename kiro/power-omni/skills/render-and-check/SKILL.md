---
name: render-and-check
description: Check an Omni scene, look at its frames, and render it. Use after writing or changing a scene, before saying it works, and when a frame looks wrong.
---

# Render and check

Look at the frames before you render the video. Each step has an MCP tool and an `omni` command; use whichever you have. Paths are relative to the project folder.

## The loop
1. `omni_check` (`omni check scene.ts`): compile errors, validation, theme contrast, missing glyphs, layout problems on sampled frames. Fix every error. It exits 1 while one is left.
2. `omni_stills` (`omni stills scene.ts --at 0,1.5,3`): PNG key frames at those seconds. Look at them. Equal frame hashes mean equal pixels.
3. `omni_sheet` (`omni sheet scene.ts --frames 9`): one labeled PNG of the whole timeline. Use it to judge pacing and what is on screen when.
4. `omni_inspect` (`omni inspect scene.ts --at 1.5`): the scene tree as text with resolved values. With `id` (`omni why scene.ts <id> --at 1.5`) it says why one node is where it is or why it is hidden.
5. `omni_render` with `frames: "0-29"` first, then the full render (`omni render scene.ts -o out/scene.mp4`). Presets are listed by `omni presets`.

Repeat 1 to 4 until the stills match what was asked, then render.

## Cost and limits
- `omni_render` stops when its estimate is over 10 minutes or the cost limit and says so. Ask the person, then call again with `confirm: true`.
- Run one render at a time. Use `workers: 1` or `2`; more can run the machine out of memory.
- `omni doctor` says what is missing (ffmpeg, encoders, fonts) when a render fails to start.

## When a frame looks wrong
- Text outside its box or overlapping: `omni_check` shows the layout issue; `omni why` shows the relations.
- Invisible node: `omni why` ends with the chain of ancestors; one of them hides it or its time window has not started.
- Nothing seems to move: compare the hashes of two stills; if they match, nothing animates between them.

Details: `omni docs render`, `omni docs cli`, `omni docs mcp`, `omni docs pipeline`.
