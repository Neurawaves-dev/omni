# blueprint-system

A system diagram in the **blueprint** theme whose boxes and arrows draw on, with a mask reveal that traces one order through the system. 20 s, 1920x1080 at 30 fps, no audio.

![frame sheet](sheet.png)

The system, its nine services and every number are invented; no real product appears.

## What it shows

1. The grid and the sheet border draw in, and the heading says what the drawing shows.
2. Nine boxes and eight arrows draw on in the order data flows, in six waves 0.85 s apart: the outline closes, then the name, the description and the reference number fade in. Synchronous calls are solid white, asynchronous events dashed cyan.
3. A title block and a legend complete the sheet.
4. A scan line wipes across the sheet at constant speed and a **mask reveal** shows the path one order takes: yellow boxes, thick arrows and the time of each hop (24 + 6 + 9 + 31 + 48 = 118 ms).
5. A note totals the hops, and one marker travels the traced path, pulsing each box as it passes.

## Omni features it uses

- `@omni/vector`: `mask(content, matte, { feather })` with a moving matte rect, and dashed, trimmed strokes (`trimEnd`) for the draw-on.
- `@omni/core`: `rect` outlines and `path` arrows drawn on with stroke trims; an open arrowhead per arrow, rotated to the line; keyframed positions for the marker.
- `@omni/layout`: the kicker and heading are placed by relations to the safe zone and to each other.
- `@omni/text`: monospaced names (JetBrains Mono) over one-line descriptions (Inter), per-word kinetic reveal for the heading.
- `@omni/themes`: `theme: { id: 'blueprint' }` gives the type styles; every color, easing, duration, dash pattern, stroke width and the stagger is read from the theme's tokens (`tokensOf(getTheme('blueprint'))`), so the scene holds no expressions and prints as JSON ([`scene.json`](scene.json), made with `omni scene print`). The theme's 0.04 grain is left out: it would cost about 0.9 s a frame for no visible gain.
- Boxes and arrows sit on a 20 px grid, so every arrow starts and ends on a box edge (a test checks it).
- `brief.json` passes `omni brief check`.

## Render

```sh
pnpm omni check examples/gallery/blueprint-system/scene.ts
pnpm omni render examples/gallery/blueprint-system/scene.ts -o out/gallery/blueprint-system.mp4 --workers 1
pnpm omni sheet out/gallery/blueprint-system.mp4 --frames 9 --cols 3 --width 420 -o examples/gallery/blueprint-system/sheet.png
```

Measured on one worker: 600 frames in 2 min 49 s (279 ms a frame, 3.6 fps).
