# vertical-short

![Ten frames of the piece](sheet.png)

A 9:16 social short, **"How long is a million seconds?"**: eleven days, and a billion seconds is almost thirty-two years. 21 s, 1080x1920 at 30 fps, narrated, with burned-in karaoke captions, a synthesized bed that ducks under the voice, and sound effects. Theme: `playful`.

## What it shows
1. A QUICK QUIZ tag and the question, while a counter races up to 1,000,000.
2. The answer, `11.5 days`, as eleven violet day-blocks and a half block.
3. "Now a billion seconds?": the counter races up to 1,000,000,000, then shrinks to the top and `31.7 years` pops in as 31 dots and a smaller pink one.
4. "One thousand times more": `1,000,000`, a `× 1,000` pill, and `1,000,000,000` with its three extra zeros in pink.
5. A pink card: "Follow for more numbers that feel fake."

A five-segment progress bar fills across the top, one segment per scene.

## The safe zone
Everything that carries meaning sits inside the vertical safe zone: **x 120 to 780, y 288 to 1248** on 1080x1920, the strictest edge of TikTok, Reels and Shorts ([layout](../../../docs/agents/layout.md#safe-zones-and-flags)). That is why the content block is narrow and the bottom third holds only the soft background shapes: the platforms cover it with their own captions and buttons. The captions are two lines of at most 15 characters and sit at the bottom of the zone. `examples/test/gallery-a.test.ts` checks the zone's numbers, that no node flagged `safe` is reported outside it at any sampled frame, and that the caption box (text plus padding) stays inside at every sampled caption frame.

## Omni features used
- The vertical safe zone, `layout: { safe: true }` on every block, and the layout report as a check ([layout](../../../docs/agents/layout.md)).
- Karaoke captions from the theme (`mode: 'karaoke'`, the pill box, the pink highlight), built for 9:16 with `maxChars: 15` and two lines ([speech](../../../docs/agents/speech.md#captions)).
- Counters written in the scene expression language that follow narration anchors: `ease('expo-out', clamp((time - anchor('word-6')) / 1.7, 0, 1))`, formatted with thousands separators. No TS expressions, so the scene prints as `scene.json` ([scene](../../../docs/agents/scene.md)).
- Springs from the theme (`motion.spring.bouncy` for the big numbers and cards, `snappy` for the blocks and dots), `back-out` entrances, a kinetic reveal by word and by line.
- Cue anchors: each scene starts on its cue (`{show million}`, `{show billion}`...), the half-day and the 32 dots pop in sequence, the pill pops on the word "one" and the last number on "more".
- A synthesized bed (a sine bass and a plucked arpeggio, C Am F G at 120 BPM) ducked 7 dB under the voice, the playful sound palette for the pops and counters, normalized to -14 LUFS ([audio](../../../docs/agents/audio.md)).
- The `playful` theme: every color, spring, easing, duration and radius is read from it (`look('playful')` in `../kit-a.ts`).

## Files
| File | What |
|---|---|
| `scene.ts` | the scene |
| `scene.json` | the same scene from `omni scene print`; `omni render scene.json` draws the same frames |
| `script.txt` | the cue script the narration is made from |
| `assets/narration.wav`, `assets/narration.json` | the fake voice reading it, and its word and cue timings (16 kHz formant speech, nobody's voice) |
| `brief.json` | the nine-layer brief (`omni brief check` passes) |
| `sheet.png` | a frame sheet of the render |

## Render
```sh
pnpm omni render examples/gallery/vertical-short/scene.ts -o out/gallery/vertical-short.mp4 --workers 1
```
11 s on the dev machine, 2.2 MB. Re-make the fake narration with `node examples/gallery/make-narration-a.ts vertical-short`.

## Narrate it with a real voice
The scene reads `assets/narration.json` and nothing else about the voice. Write a provider module ([speech](../../../docs/agents/speech.md#custom-providers)), then:

```sh
pnpm omni voice examples/gallery/vertical-short/script.txt \
  -o examples/gallery/vertical-short/assets/narration.wav \
  --provider module:/absolute/path/to/your-provider.ts --lang en
pnpm omni render examples/gallery/vertical-short/scene.ts -o out/gallery/vertical-short-real.mp4 --workers 1
```
The scene's length follows the narration, and every scene, counter, block and caption moves to its spoken word. `scene.json` carries the fake narration's anchor times: re-print it with `omni scene print` after changing the voice. The golden hashes are for the fake voice: restore it with `node examples/gallery/make-narration-a.ts vertical-short` before running `examples/test/gallery-a.test.ts`.
