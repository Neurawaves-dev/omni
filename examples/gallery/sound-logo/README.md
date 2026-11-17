# sound-logo

An eight second logo sting ("NEURAWAVES PRESENTS", the owner's own name, so no third-party mark) in the **noir** theme: a synthesized score, sound effects placed on beat anchors, and a picture that changes only on those beats, with a color grade, a vignette and film grain. 8 s, 1920x1080 at 30 fps, stereo 48 kHz at -14 LUFS.

![frame sheet](sheet.png)

Nothing comes from outside: the mark is drawn, the name is made up, and every sound is synthesized in code. No image, font, music or sample is used.

## What it shows

The score is a heartbeat pulse and a low drone at 120 BPM. `detectBeats` finds the 13 pulses (0.505 s, 1.006 s, ... within 10 ms of the half-second grid), and `beatAnchors` turns them into `beat-0` to `beat-12`. Everything else is placed on those anchors:

| Anchor | Time | Sound | Picture |
|---|---|---|---|
| `beat-0` | 0.5 s | first pulse | a crimson line starts to draw from the center and brightens on every pulse |
| `beat-1` | 1.0 s | riser starts (`build`) | |
| `beat-4` | 2.5 s | whoosh (`transition`) | the line retracts as a split disc opens from it |
| `beat-5` | 3.0 s | impact (`hit`) and swoosh (`appear`) | flash, a small punch of scale, the name appears letter by letter while its spacing closes in |
| `beat-7` | 4.0 s | chime (`highlight`) | the tagline and two gold rules |
| `beat-12` | 6.5 s | one low thud (`hit`, down an octave) | fade to black |

## Omni features it uses

- `@omni/audio`: `synth` recipes for the pulse and the drone, `detectBeats` and `beatAnchors`, `sfx(role, at(anchor), { palette })` with the noir theme's palette (`soundPalette`), a `reverb` send, a `fade`, and the master stage (`normalize: { platform: 'youtube' }` with the true-peak limiter).
- `@omni/vector`: a 9-point `.cube` LUT written in code (`writeCube`, `lutAsset`) and applied with `adjust('lut')`, `adjust('vignette')`, and `adjust('grain')` whose phase is the frame number. The grain is the theme's 0.4 at a fifth of its strength, because eight seconds of full grain lift the blacks.
- `@omni/core`: tweens and keyframes started from anchors (`at('beat-5', { offset })`), trimmed strokes for the line and the rules, `scaleX` on two half-disc paths for the opening.
- `@omni/text`: Source Serif 4 at weight 300 from the theme, per-grapheme kinetic reveal, an animated `letterSpacing`.
- `@omni/themes`: `theme: { id: 'noir' }`; every color, easing, duration and the sound palette come from the theme's tokens. The only expression is the grain's frame counter, written in the scene language, so [`scene.json`](scene.json) (made with `omni scene print`, audio graph and anchors included) renders the same frames and mixes the same sound.
- `brief.json` passes `omni brief check`.

## Loudness

| Measure | Value |
|---|---|
| Mix (`mixComposition`, 48 kHz float) | -14.01 LUFS integrated, -1.02 dBTP true peak, loudness range 8.3 LU |
| The rendered MP4's AAC track (`ffmpeg -af ebur128=peak=true`) | -14.2 LUFS integrated, -0.9 dBFS true peak (the AAC encoder adds a little), sample peak -0.98 dBFS, nothing clipped |

## Render

```sh
pnpm omni check examples/gallery/sound-logo/scene.ts
pnpm omni render examples/gallery/sound-logo/scene.ts -o out/gallery/sound-logo.mp4 --workers 1
pnpm omni render examples/gallery/sound-logo/scene.ts -o out/gallery/sound-logo.wav     # the mix alone
ffmpeg -i out/gallery/sound-logo.mp4 -vn -af ebur128=peak=true -f null -                # measure it
```

The LUT, the vignette and the grain run as shaders on the CPU raster, so the picture takes 13 min 45 s on one worker (3.4 s a frame). The mix takes under a second.
