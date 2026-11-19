# The demo film

The Devpost video, made with Omni: 2 minutes 49 seconds (169.4 s), 1920x1080 at 30 fps, narrated in English, with captions burned in and an `.srt` beside it. Every frame is drawn by an Omni scene and every sound is synthesized or narrated; nothing is a third-party image, font, recording or piece of music. The sheet of the finished film is [`sheet.png`](sheet.png).

| Scene | What it shows |
|---|---|
| `s1-problem` | Agents write video code but cannot see it, check it or keep a visual on its word (swiss theme) |
| `s2a-code`, `s2b-gallery` | A scene is code and one command renders it; the eight gallery pieces as a wall |
| `s3-loop` | `omni check`, `omni sheet` and `omni inspect` typed into a terminal rebuilt as an Omni scene, with the output they really printed |
| `s4a-studio`, `s4b-themes` | The studio's canvas, timeline and inspector, and the theme switch, captured from `pnpm -F @omni/studio dev:fake` |
| `s5*`, `s6*` | One real hosted lesson in English and one in Arabic, captured from `dev:hosted`, with chips placed at the moments the page logged each cue |
| `s7-kiro` | The spec, steering, hooks and power of the repository, drawn as a blueprint from the real files |
| `s8-close` | The wordmark and the three commands that get to a first render |

## Files
- `brief.json` and `storyboard.json`: the nine-layer brief (passes `omni brief check`) and the storyboard with a time budget per scene (`omni stills --storyboard examples/demo/storyboard.json` draws one frame of each scene).
- `timeline.ts`: the film's clock. A scene is as long as its narration plus 0.35 s before and 0.45 s after, or longer where the pictures need it.
- `scenes/`: one scene module per entry of the timeline, `kit.ts` and `footage-scene.ts` (shared helpers), `audio.ts` and `music.ts` (the whole mix: narration, synthesized music ducked under it, soft cut sounds, -14 LUFS).
- `scripts/`: the cue scripts of the narration, one per scene, every visual cue pinned to a word. `data/narration/` holds the words, cues and timings the narration produced.
- `loop/`: the title card of the agent-loop scene, `draft.ts` (fails its check on purpose, with two layout problems) and `fixed.ts`.
- `capture/`: the scripts that make everything the scenes are built from (below). `data/` holds what they recorded in a form that fits in git: the real terminal output, the frame lists and logged cues of the footage, and the sheet `omni sheet` wrote.
- `build.ts`: renders the scenes, mixes the sound, joins them and writes the frame sheet and the `.srt`.

## Rebuild
Needs ffmpeg, the studio built (`pnpm -F @omni/studio build`) and, for a real lesson or a narration, the private voice bridge. Run one heavy process at a time.

```sh
node examples/demo/capture/terminal.ts        # the commands of the loop scene, run for real
node examples/demo/capture/gallery.ts         # a still of each gallery piece
pnpm -F @omni/studio dev:fake                 # then, with its password in DEMO_STUDIO_PASSWORD:
node examples/demo/capture/studio.ts          # the studio canvas, two clips of 1280x800 frames
pnpm -F @omni/studio dev:hosted               # the hosted engine adapter on 127.0.0.1 must be running first
node examples/demo/capture/hosted.ts --lang en    # a real lesson, billed by the minute (about USD 0.02 to 0.03)
node examples/demo/capture/hosted.ts --lang ar
node examples/demo/capture/manifest.ts        # frame lists and logged cues into data/footage.json
DEMO_VOICE_MODULE=module:<bridge module> DEMO_VOICE_ID=<voice> node examples/demo/capture/narrate.ts
node examples/demo/build.ts                   # out/demo/omni-demo.mp4 and omni-demo.srt
```

The narration audio is committed beside its timings in `data/narration/`. The footage frames and the finished MP4 are not (`out/demo/`, ignored by git). The scenes that use footage pass `omni check` only where that footage is on disk, and the tests (`examples/test/demo.test.ts`) skip those checks otherwise.

## Real calls
The capture and narration scripts are the only code here that spends money. A hosted lesson is limited to 100 s, the narration script refuses an estimate over `--max-usd`, and the private bridge logs every call. The browser that drives the studio resolves only `127.0.0.1` and, for the lesson, the call room's own domain, which never appears on screen.
