# quadratic

![Nine frames of the piece](sheet.png)

The quadratic formula derived step by step on a chalkboard, then tried on `x^2 - 3x + 2 = 0`. 39 s, 16:9, 1920x1080 at 30 fps, narrated. Theme: `chalk`.

## What it shows
1. `ax^2 + bx + c = 0` is written on in chalk, and `a`, `b` and `c` take their colors (yellow, blue, green) on the words "a, b and c".
2. Four steps (divide by a, complete the square, take the square root, solve for x) morph the terms that stay: the three letters keep their color and slide to their new places, the rest fades. Each step starts on the word that names it. A chalk circle fills in for every step.
3. The finished formula is boxed in chalk, then shrinks to the left of the board on "Try it on x squared...".
4. The example's numbers are put into the formula (the terms `a`, `b`, `c` turn into `1`, `-3`, `2` in place), it simplifies to `x = 3 ± 1 over 2`, and the parabola is drawn with its two roots, `x = 1` and `x = 2`, marked on the axis and ringed.

## Omni features used
- Term morphs by id: `tex` with `{{a: a}}` terms and keyframes between expressions ([math](../../../docs/agents/math.md)).
- Plots: `plot.grid`, `plot.axes`, `plot.function` drawn on ([math](../../../docs/agents/math.md)).
- Narration with cue anchors: every visual is `at(cueAnchor(n, 'show', '<step>'))`, so changing the voice moves the picture with it ([speech](../../../docs/agents/speech.md)). The chips `b = -3` and `c = 2` are pinned to the spoken words "b" and "c".
- Captions that light the spoken word, kinetic text, a synthesized sound palette (the theme's), loudness normalized to -14 LUFS.
- The `chalk` theme: every color, easing and duration is read from it (`look('chalk')` in `../kit-a.ts`), the composition names `theme: { id: 'chalk' }`, and the fonts (Caveat, the math font) come from its type tokens. The eraser smudges and chalk dust are static, seeded shapes (the theme's grain is a per-frame effect that costs about 0.9 s a frame at 1080p).

## Files
| File | What |
|---|---|
| `scene.ts` | the scene |
| `script.txt` | the cue script the narration is made from |
| `assets/narration.wav`, `assets/narration.json` | the fake voice reading it, and its word and cue timings (16 kHz formant speech, nobody's voice) |
| `brief.json` | the nine-layer brief (`omni brief check` passes) |
| `sheet.png` | a frame sheet of the render |

There is no `scene.json`: `omni scene print` writes one, but `omni scene check` and `omni render` cannot read it, because the CLI does not register the math pack (`tex`, `plot.*`) for JSON scenes (see the follow-ups in `docs/progress/entries/T34a.md`).

## Render
```sh
pnpm omni render examples/gallery/quadratic/scene.ts -o out/gallery/quadratic.mp4 --workers 1
```
28 s on the dev machine, 2.2 MB. Re-make the fake narration with `node examples/gallery/make-narration-a.ts quadratic`.

## Narrate it with a real voice
The scene reads `assets/narration.json` and nothing else about the voice, so a real narration of the same script replaces it. Write a provider module ([speech](../../../docs/agents/speech.md#custom-providers)), then:

```sh
pnpm omni voice examples/gallery/quadratic/script.txt \
  -o examples/gallery/quadratic/assets/narration.wav \
  --provider module:/absolute/path/to/your-provider.ts --lang en
pnpm omni render examples/gallery/quadratic/scene.ts -o out/gallery/quadratic-real.mp4 --workers 1
```
`omni voice` prints a cost estimate first and writes the WAV and its JSON. The scene's length follows the narration (voice length plus 2.2 s), and every cue moves to the word it sits before. The golden hashes in `examples/test/golden/gallery-quadratic.json` are for the fake voice: the test `gallery-a.test.ts` checks the committed narration is what the fake voice makes, so restore it with `node examples/gallery/make-narration-a.ts quadratic` before running the tests.
