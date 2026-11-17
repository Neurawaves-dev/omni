# terminal-explainer

A CLI walkthrough in the **terminal** theme: four typed commands with colored output, a progress bar, a highlighted result and one scroll, beside a column that names the step that is running. 26 s, 1920x1080 at 30 fps, no audio.

![frame sheet](sheet.png)

The tool (`sproutctl`), the service and the address (`example.test` is a reserved name) are invented; no real product appears.

## What it shows

1. A window opens and `sproutctl init api-service` is typed key by key, with small pauses after spaces and dashes.
2. `sproutctl check` prints a green line, an amber warning and a muted hint.
3. `sproutctl deploy --env staging` runs a progress bar, prints three results and highlights the address in four steps.
4. `sproutctl logs --tail 3` scrolls the session up four lines in 0.3 s and prints three log lines in two colors.
5. A blinking prompt waits at the end, with all four steps ticked off.

## Omni features it uses

- `@omni/text`: monospaced code type with ligatures off, per-key typing as text keyframes (the string grows one character per key), colored `spans`, per-grapheme kinetic reveal for the title, the progress bar as an animated string.
- `@omni/layout`: the kicker, title and footnote are placed by relations (`below`, `alignX`, `alignY`) against the window and the safe zone; the window is centered in the safe zone; the session sits in a group `centerIn` the window.
- Group `clip` and a keyframed `y` for the scrolling body; a block cursor whose x, y and opacity are keyframes that follow the typing, blink while idle and hide while output prints.
- `@omni/themes`: `theme: { id: 'terminal' }` gives the type styles, and every color, easing and duration is read from the theme's tokens (`tokensOf(getTheme('terminal'))`). The theme's scanlines and grain are drawn with a `path` and `adjust('grain')` from `@omni/vector`; the grain's `phase` is the only expression (`frame`, in the scene language), so [`scene.json`](scene.json) (made with `omni scene print`) renders the same frames.
- `brief.json` passes `omni brief check`.

## Render

```sh
pnpm omni check examples/gallery/terminal-explainer/scene.ts
pnpm omni render examples/gallery/terminal-explainer/scene.ts -o out/gallery/terminal-explainer.mp4 --workers 1
pnpm omni sheet out/gallery/terminal-explainer.mp4 --frames 9 --cols 3 --width 420 -o examples/gallery/terminal-explainer/sheet.png
```

The film grain runs as a shader on the CPU raster, so this render took 11 min 53 s on one worker (912 ms a frame, 1.1 fps); the data-story chart, which has no grain, renders at 24 ms a frame.
