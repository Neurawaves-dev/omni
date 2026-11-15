# Omni examples

Reference compositions, each with golden frame hashes in `test/golden/`.

| Scene | What it covers | Render |
|---|---|---|
| `spine/shapes.ts` | 10 s at 1080p30: rects, ellipses, paths, springs, staggered entrances, linear, radial and conic gradients, dashes, trims, a clipped image with a push-in, TS expressions | `pnpm omni render examples/spine/shapes.ts -o out/shapes.mp4` |
| `spine/sound.ts` | 10 s at 1080p30 with sound: a synthesized 120 BPM music bed, beat detection into beat anchors, sound effects on beats, a synthesized voice line with word anchors that ducks the music, a reverb send, normalization to -14 LUFS; visuals pulse on beats, light each word and meter the ducking | `pnpm omni render examples/spine/sound.ts -o out/sound.mp4` |

`spine/assets/tile.png` is generated with CanvasKit by `spine/make-tile.ts` (`pnpm -F @omni/examples make:tile`), and `spine/assets/voice.wav` (a formant-synthesized line, "Omni makes sound from code", 24 kHz mono) by `spine/make-voice.ts` (`pnpm -F @omni/examples make:voice`); tests check the committed files equal what the scripts make. No external images or recordings are used.

Golden hashes: `pnpm -F @omni/examples test` checks them; after an intended visual change, look at a frame sheet, then re-record with `pnpm -F @omni/examples golden:update`. The sound scene's golden file also holds the BLAKE3 of its float32 mix; re-record it with `pnpm -F @omni/examples golden:sound` after looking at the frames and listening to the mix. Hashes hold for the same package versions and JS engine; the files record which.
