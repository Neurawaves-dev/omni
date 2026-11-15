# Omni examples

Reference compositions, each with golden frame hashes in `test/golden/`.

| Scene | What it covers | Render |
|---|---|---|
| `spine/shapes.ts` | 10 s at 1080p30: rects, ellipses, paths, springs, staggered entrances, linear, radial and conic gradients, dashes, trims, a clipped image with a push-in, TS expressions | `pnpm omni render examples/spine/shapes.ts -o out/shapes.mp4` |
| `spine/type.ts` | 8 s at 1080p30: an English headline revealed word by word, an Arabic line revealed letter by letter through a mask over its shaped run, a mixed-direction line (Arabic with an English product name and numbers, as spans in two fonts), an auto-fit card whose box grows, text on a curve, an animated variable weight | `pnpm omni render examples/spine/type.ts -o out/type.mp4` |

`spine/assets/tile.png` is generated with CanvasKit by `spine/make-tile.ts` (`pnpm -F @omni/examples make:tile`); a test checks the committed file equals what the script makes. No external images are used.

Golden hashes: `pnpm -F @omni/examples test` checks them; after an intended visual change, look at a frame sheet (`node packages/text/scripts/sheet.ts <scene> out/sheet.png`), then re-record with `pnpm -F @omni/examples golden:update [shapes] [type]`. Hashes hold for the same package versions and JS engine; the file records which.
