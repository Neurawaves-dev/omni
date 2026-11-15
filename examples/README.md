# Omni examples

Reference compositions, each with golden frame hashes in `test/golden/`.

| Scene | What it covers | Render |
|---|---|---|
| `spine/shapes.ts` | 10 s at 1080p30: rects, ellipses, paths, springs, staggered entrances, linear, radial and conic gradients, dashes, trims, a clipped image with a push-in, TS expressions | `pnpm omni render examples/spine/shapes.ts -o out/shapes.mp4` |
| `spine/type.ts` | 8 s at 1080p30: an English headline revealed word by word, an Arabic line revealed letter by letter through a mask over its shaped run, a mixed-direction line (Arabic with an English product name and numbers, as spans in two fonts), an auto-fit card whose box grows, text on a curve, an animated variable weight | `pnpm omni render examples/spine/type.ts -o out/type.mp4` |
| `spine/sound.ts` | 10 s at 1080p30 with sound: a synthesized 120 BPM music bed, beat detection into beat anchors, sound effects on beats, a synthesized voice line with word anchors that ducks the music, a reverb send, normalization to -14 LUFS; visuals pulse on beats, light each word and meter the ducking | `pnpm omni render examples/spine/sound.ts -o out/sound.mp4` |
| `spine/narration.ts` | 12 s at 1080p30, narrated: a cue script spoken by the fake provider, shapes that appear on their words (cue anchors), a pop on each cue, a timeline that lights each word and fires each cue, a `~` span, an `@end +0.2s` cue, burned-in captions with a word-by-word highlight; the `arabic` export re-voices it through the fake translator, with right-to-left captions and layout | `pnpm omni render examples/spine/narration.ts -o out/narration.mp4` (add `--export arabic`) |

`spine/assets/tile.png` is generated with CanvasKit by `spine/make-tile.ts` (`pnpm -F @omni/examples make:tile`), and `spine/assets/voice.wav` (a formant-synthesized line, "Omni makes sound from code", 24 kHz mono) by `spine/make-voice.ts` (`pnpm -F @omni/examples make:voice`); tests check the committed files equal what the scripts make. No external images or recordings are used.

`spine/assets/narration-en.wav` and `narration-ar.wav` (16 kHz mono, formant speech from `@omni/speech`'s fake provider) and their JSON timings come from `spine/make-narration.ts` (`pnpm -F @omni/examples make:narration`), which narrates `spine/narration-script.ts` and re-voices it in Arabic; the test checks the committed files are what it makes, and that every cue fires on its word with 0 ms error. Re-record the scene's goldens (frames and both mixes) with `pnpm -F @omni/examples golden:narration`.

Golden hashes: `pnpm -F @omni/examples test` checks them. After an intended visual change, look at a frame sheet (`node packages/text/scripts/sheet.ts <scene> out/sheet.png`), then re-record with `pnpm -F @omni/examples golden:update [shapes] [type]`. The sound scene's golden file also holds the BLAKE3 of its float32 mix; re-record it with `pnpm -F @omni/examples golden:sound` after looking at the frames and listening to the mix. Hashes hold for the same package versions and JS engine; the files record which.
