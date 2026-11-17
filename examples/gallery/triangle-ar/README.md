# triangle-ar

![Nine frames of the piece](sheet.png)

An Arabic geometry lesson on a notebook page: **the three angles of a triangle add up to 180 degrees**. 33 s, 16:9, 1920x1080 at 30 fps, narrated in Arabic, with right-to-left captions. Theme: `paper`.

## What it shows
1. The title is written onto the page from its right edge and underlined in red pen, and the question the lesson answers is written below it: `١ + ٢ + ٣ = ؟`.
2. A triangle appears on the words that name its vertices (أ، ب، ج): the dots land on the words, then the sides draw.
3. Its angles get their numbers as "واحد، واثنان، وثلاثة" are spoken, each with its own color.
4. A dashed line through the apex is drawn parallel to the base. The two base angles are carried to the apex (alternate angles are equal), where the three colored angles fill a straight angle, marked `١٨٠°`.
5. The answer is set right to left under the steps: `١ + ٢ + ٣ = ١٨٠°`.

The page reads right to left: the margin rule, the title, the numbered steps (each slides in from the right and fades to the muted ink when the next one starts), the captions and the closing equation. The figure keeps its drawing orientation.

## Omni features used
- Arabic text: shaping through the text pack, a cluster-safe grapheme reveal for the title (a mask over the joined run), Arabic-Indic digits, mixed digits and letters in one line, `direction: 'rtl'` ([text](../../../docs/agents/text.md)).
- A right-to-left `row` that lays the closing equation and the question out from the right ([layout](../../../docs/agents/layout.md)).
- A `geometry` construction (points, segments, a polygon, angles with tick marks, a parallel, an arc) built on `build` keyframes pinned to word anchors, so each element appears on the word that names it ([math](../../../docs/agents/math.md)). Point and angle names are `text` nodes in Arabic, since the construction's own labels are TeX.
- Arabic narration with cue anchors and right-to-left captions (`lang: 'ar'`, one caption line) ([speech](../../../docs/agents/speech.md)); numbers in the script are written as words ("مئة وثمانون") so the voice reads them and the captions show them.
- The `paper` theme: colors, easings and durations from its tokens (`look('paper')` in `../kit-a.ts`), the paper grain from its texture token, and ruled lines and a red margin in its grid and red-pen colors. The Arabic faces (Noto Kufi Arabic for the title and equations, Noto Naskh Arabic for the rest) are named in the scene because the paper theme's own families have no Arabic glyphs.

## Files
| File | What |
|---|---|
| `scene.ts` | the scene |
| `script.txt` | the Arabic cue script the narration is made from |
| `assets/narration.wav`, `assets/narration.json` | the fake voice reading it, and its word and cue timings (16 kHz formant speech, nobody's voice) |
| `brief.json` | the nine-layer brief (`omni brief check` passes) |
| `sheet.png` | a frame sheet of the render |

There is no `scene.json`: the CLI cannot read a JSON scene that uses the math pack (see the follow-ups in `docs/progress/entries/T34a.md`).

## Render
```sh
pnpm omni render examples/gallery/triangle-ar/scene.ts -o out/gallery/triangle-ar.mp4 --workers 1
```
53 s on the dev machine, 4 MB. Re-make the fake narration with `node examples/gallery/make-narration-a.ts triangle-ar`.

## Narrate it with a real voice
The scene reads `assets/narration.json` and nothing else about the voice. Write a provider module ([speech](../../../docs/agents/speech.md#custom-providers)), then:

```sh
pnpm omni voice examples/gallery/triangle-ar/script.txt \
  -o examples/gallery/triangle-ar/assets/narration.wav \
  --provider module:/absolute/path/to/your-provider.ts --lang ar
pnpm omni render examples/gallery/triangle-ar/scene.ts -o out/gallery/triangle-ar-real.mp4 --workers 1
```
The scene's length follows the narration (voice length plus about 2.2 s) and every cue, vertex and angle number moves to its spoken word. Real Arabic voices time a word after a number less exactly than the fake one; the script avoids digits for that reason. The golden hashes are for the fake voice: restore it with `node examples/gallery/make-narration-a.ts triangle-ar` before running `examples/test/gallery-a.test.ts`.
