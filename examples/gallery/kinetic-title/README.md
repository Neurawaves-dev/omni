# kinetic-title

![Nine frames of the piece](sheet.png)

A kinetic typography opener in the Swiss style. 16 s, 16:9, 1920x1080 at 30 fps, with synthesized sound on a 120 BPM grid. Theme: `swiss`.

## What it shows
1. **Weight.** is revealed letter by letter from under its baseline while the weight of one line of Inter swells from 100 to 900, so the letters arrive hairline-thin and finish black.
2. **Rhythm.** lands from the middle outward, and six bars under it count the next six beats, red while they are the current one.
3. **Space.** thins to 200 and its letters spread across the page.
4. The three words stack in a lockup between thick rules, beside a red brand bar. Their weights fall into a ladder (900, 500, 100) and then flip over (100, 500, 900) on the last bar.

The frame is the same throughout: a thick top rule, a counter (`01 / 04` to `04 / 04`), a live readout of the weight axis (`wght 612`, written as an expression), and eight squares that step through the beat.

## Omni features used
- Per-grapheme kinetic text under a clip, with `order` (`forward`, `center`, `edges`) and a variable `wght` axis and `letterSpacing` animated through tweens ([text](../../../docs/agents/text.md)).
- Anchors: four section markers and 32 beat anchors on the 120 BPM grid; every start, window and sound is `at('word-2')` or `at('beat-9')`, so moving a marker moves the picture and the sound together ([core](../../../docs/agents/core.md)).
- A readout written in the scene expression language (`prop('w1', 'weight')`, so it reads the animated weight of whichever word is on screen), which keeps the scene free of TS expressions and lets it print as JSON ([scene](../../../docs/agents/scene.md)).
- A synthesized sound palette: a tick on every beat, impacts on the section starts, swooshes on the exits, a riser into the lockup, normalized to -14 LUFS ([audio](../../../docs/agents/audio.md)).
- The `swiss` theme: every color, easing, duration and stroke width is read from it (`look('swiss')` in `../kit-a.ts`) and the composition names `theme: { id: 'swiss' }`.

## Files
| File | What |
|---|---|
| `scene.ts` | the scene |
| `scene.json` | the same scene from `omni scene print`; `omni render scene.json` draws the same frames |
| `brief.json` | the nine-layer brief (`omni brief check` passes) |
| `sheet.png` | a frame sheet of the render |

## Render
```sh
pnpm omni render examples/gallery/kinetic-title/scene.ts -o out/gallery/kinetic-title.mp4 --workers 1
pnpm omni render examples/gallery/kinetic-title/scene.json -o out/gallery/kinetic-title-json.mp4 --workers 1
```
7 s on the dev machine, 1 MB.

## Voice
The piece has no narration; the type carries it. To put a voice over it, write a cue script and narrate it with a real provider module ([speech](../../../docs/agents/speech.md#custom-providers)), then add a `voiceClip` to the audio graph as `quadratic/scene.ts` does:

```sh
pnpm omni voice examples/gallery/kinetic-title/script.txt \
  -o examples/gallery/kinetic-title/assets/narration.wav \
  --provider module:/absolute/path/to/your-provider.ts --lang en
```
