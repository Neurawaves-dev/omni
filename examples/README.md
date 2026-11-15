# Omni examples

Reference compositions, each with golden frame hashes in `test/golden/`.

| Scene | What it covers | Render |
|---|---|---|
| `spine/shapes.ts` | 10 s at 1080p30: rects, ellipses, paths, springs, staggered entrances, linear, radial and conic gradients, dashes, trims, a clipped image with a push-in, TS expressions | `pnpm omni render examples/spine/shapes.ts -o out/shapes.mp4` |
| `spine/type.ts` | 8 s at 1080p30: an English headline revealed word by word, an Arabic line revealed letter by letter through a mask over its shaped run, a mixed-direction line (Arabic with an English product name and numbers, as spans in two fonts), an auto-fit card whose box grows, text on a curve, an animated variable weight | `pnpm omni render examples/spine/type.ts -o out/type.mp4` |
| `spine/sound.ts` | 10 s at 1080p30 with sound: a synthesized 120 BPM music bed, beat detection into beat anchors, sound effects on beats, a synthesized voice line with word anchors that ducks the music, a reverb send, normalization to -14 LUFS; visuals pulse on beats, light each word and meter the ducking | `pnpm omni render examples/spine/sound.ts -o out/sound.mp4` |

`spine/assets/tile.png` is generated with CanvasKit by `spine/make-tile.ts` (`pnpm -F @omni/examples make:tile`), and `spine/assets/voice.wav` (a formant-synthesized line, "Omni makes sound from code", 24 kHz mono) by `spine/make-voice.ts` (`pnpm -F @omni/examples make:voice`); tests check the committed files equal what the scripts make. No external images or recordings are used.

Golden hashes: `pnpm -F @omni/examples test` checks them. After an intended visual change, look at a frame sheet (`node packages/text/scripts/sheet.ts <scene> out/sheet.png`), then re-record with `pnpm -F @omni/examples golden:update [shapes] [type]`. The sound scene's golden file also holds the BLAKE3 of its float32 mix; re-record it with `pnpm -F @omni/examples golden:sound` after looking at the frames and listening to the mix. Hashes hold for the same package versions and JS engine; the files record which.

Browser parity: `pnpm -F @omni/examples parity:browser` bundles `browser/page.ts`, serves it from 127.0.0.1 and drives one headless Chromium per GPU setup. It compares sampled frames of every scene on the browser raster and WebGL2 backends with Node's, exports spine/shapes and spine/sound to MP4 through WebCodecs and checks them with ffprobe, runs `@omni/audio`'s worklet on spine/sound against the offline mix bit for bit, and plays spine/type with `@omni/player`. Results go to `out/browser/result.json` ([render.md](../docs/agents/render.md#browser)).
