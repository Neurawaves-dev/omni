# Gallery

Eight finished pieces, each in a different built-in theme, made only with Omni's packs: every shape, letter and sound is drawn or synthesized in code, with no outside image, font, music or recording. Each folder holds the scene (`scene.ts`, and `scene.json` that compiles to the same composition), the brief it was made from (`brief.json`, passes `omni brief check`), a README and a frame sheet. Golden frames are checked by `pnpm -F @omni/examples test` (`test/gallery-a.test.ts`, `test/gallery-b.test.ts`).

| Example | Theme | Format | What it shows |
|---|---|---|---|
| [quadratic](quadratic/) | chalk | 16:9, 39 s, narrated | The quadratic formula derived step by step, with terms that morph by name, cues on the spoken words, then solved for x² − 3x + 2 = 0 with its roots marked on the graph |
| [triangle-ar](triangle-ar/) | paper | 16:9, 33 s, narrated in Arabic | Why a triangle's angles sum to 180°, as a construction that builds itself, laid out right to left with Arabic captions and Arabic-Indic digits |
| [kinetic-title](kinetic-title/) | swiss | 16:9, 16 s | A type sequence on one variable font: weight, rhythm and space animated per letter, ending on a stacked lockup |
| [vertical-short](vertical-short/) | playful | 9:16, 21 s | A social quiz short ("How long is a million seconds?") with counters, dot grids and burned-in captions kept above the platform's buttons |
| [data-story](data-story/) | newsroom | 16:9, 22 s | An animated bar and line chart built from a small invented CSV, with key figures and a highlighted year |
| [terminal-explainer](terminal-explainer/) | terminal | 16:9, 26 s | A CLI walkthrough: four typed commands of an invented tool with colored output, a progress bar and a scroll, beside a step list |
| [blueprint-system](blueprint-system/) | blueprint | 16:9, 20 s | A system diagram whose boxes and arrows draw on, then one order traced through it with timings |
| [sound-logo](sound-logo/) | noir | 16:9, 8 s, sound | A logo sting where every visual change lands on a beat of a synthesized score, normalized to −14 LUFS |

The ten theme stills used by the studio's theme gallery are in [themes/](themes/).

Render any of them:

```sh
pnpm omni render examples/gallery/quadratic/scene.ts -o out/quadratic.mp4 --workers 1
pnpm omni render examples/gallery/data-story/scene.json -o out/data-story.mp4
```

Render times on the reference machine (i7-10750H, CPU raster, one worker) run from 7 s (kinetic-title) to about 14 minutes (sound-logo). The theme grain and scanline textures cost about 0.9 s a frame at 1080p and make up most of the slow cases; see the follow-ups in `docs/progress/entries/T34b.md`.
