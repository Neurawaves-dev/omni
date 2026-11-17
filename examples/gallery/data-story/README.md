# data-story

An animated bar and line chart built from a small CSV, in the **newsroom** theme. 22 s, 1920x1080 at 30 fps, no audio.

![frame sheet](sheet.png)

The figures in [`trips.csv`](trips.csv) are invented and labeled as illustrative on screen; they describe no real city.

## What it shows

1. A headline states the finding, word by word.
2. Eight bars grow one year at a time (the stagger comes from the theme), and the last one turns red.
3. A gold line draws on across the same years, one segment per year, and each dot lands as the line reaches it. Two key figures count up as the evidence arrives.
4. A focus beat dims everything except 2020 and calls out the +60% jump.
5. A closing sentence and a call to action, under a slow push-in.

## Omni features it uses

- `@omni/layout`: the kicker, headline, subhead, chart card, key-figures panel and footer are placed by relations (`below`, `rightOf`, `alignX`, `alignY`, `centerIn`) and by `row` and `column` containers, with no pixel positions for any of them.
- Vector drawing from core: the gridlines and the line are `path` nodes drawn on with `trimEnd` (round caps, a casing stroke under the gold one); bars are `rect` nodes grown with `scaleY` about their base. No effect or morph was needed, so `@omni/vector` is not imported.
- `@omni/text`: per-word kinetic reveals, tabular figures (`features: { tnum: 1 }`), and strings animated by keyframes for the count-ups.
- `@omni/themes`: `theme: { id: 'newsroom' }` gives the type styles; every color, easing, duration and the stagger is read from the theme's tokens (`tokensOf(getTheme('newsroom'))`) when the scene is built, so the scene holds no expressions and prints as JSON ([`scene.json`](scene.json), made with `omni scene print`).
- `brief.json` passes `omni brief check`.

## Render

```sh
pnpm omni check examples/gallery/data-story/scene.ts
pnpm omni render examples/gallery/data-story/scene.ts -o out/gallery/data-story.mp4 --workers 1
pnpm omni sheet out/gallery/data-story.mp4 --frames 9 --cols 3 --width 420 -o examples/gallery/data-story/sheet.png
```

The JSON version renders the same frames: `pnpm omni render examples/gallery/data-story/scene.json -o out/data-story.mp4`.
