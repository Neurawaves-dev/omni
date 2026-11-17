---
name: write-a-scene
description: Write an Omni scene (a TypeScript or JSON composition) and get it compiling. Use when asked to make an animation, motion graphic, explainer shot or video with Omni.
---

# Write a scene

A scene is a `.ts` module that default-exports a `composition(...)`, or a `.json` scene. Docs load on demand: call the `omni_docs` tool (or run `omni docs <topic>`) instead of guessing an API.

## Steps
1. Call `omni_project` to see the project folder, its scenes and the linked `@omni` packages. If it has none, run `omni init` once (it writes `scene.ts` and links the packages).
2. Read only the pages you need with `omni_docs`: `core` (nodes, animation, anchors), `text`, `layout`, `vector`, `math`, `scene` (JSON scenes). Run `omni docs` alone for the index.
3. Try the code with `omni_exec` (`language: "ts"`, `code: "..."`) until it returns `ok: true`. Fix every listed problem; they come with a path and a hint. Then save the code as `scene.ts`.
4. Move on to the `render-and-check` skill before you claim the scene works.

## Rules that save a round
- Set `id`, `width`, `height`, `fps`, `duration` and `seed`. Same scene and seed always draw the same frames.
- Never read the clock or call `Math.random` in a scene. Use `rng` from `@omni/core` and tweens for motion.
- Place things by relation (`below`, `centerIn`, `inside`) before raw `x` and `y`. See `omni docs layout`.
- Colors and type come from a theme token (`token('color.accent')`), not hex literals. See the `pick-a-theme` skill.
- A text node needs fonts that have the glyphs; `omni check` lists missing glyphs.
- Error codes look like `OMNI_CORE_BAD_ID`. `omni docs OMNI_CORE_BAD_ID` explains one.

## Shape of a scene
```ts
import { composition, tween } from '@omni/core';
import { text } from '@omni/text';
import { themeBackdrop } from '@omni/themes';

export default composition({
  id: 'hello', width: 1280, height: 720, fps: 30, duration: 3, seed: 1,
  theme: { id: 'clay' },
  children: [
    themeBackdrop({ width: 1280, height: 720 }),
    text({ id: 'title', text: 'Hello', style: 'display', x: 640, y: 320, width: 1000, align: 'center',
      progress: tween(0, 1, { duration: 1 }) }),
  ],
});
```
