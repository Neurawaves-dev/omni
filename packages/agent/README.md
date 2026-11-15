# @omni/agent

The `omni` command line. T2 shipped `omni render` and `omni presets`, and T6 added sound; the rest of the agent surface (init, check, the MCP server, the docs index, briefs and scaffolds) comes with T19.

```sh
pnpm omni render examples/spine/shapes.ts -o out/shapes.mp4
pnpm omni render examples/spine/sound.ts -o out/sound.mp4                 # mixes and muxes the audio graph
pnpm omni render examples/spine/sound.ts -o out/sound.wav --audio-format s16   # the mix alone
pnpm omni render scene.ts -o out/scene.mp4 --loudness spotify               # or --loudness -16 (LUFS)
pnpm omni render scene.ts -o out/scene.mp4 --codec h264-nvenc --workers 2 --frames 0-89
pnpm omni render scene.ts -o out/vertical.mp4 --preset 9:16-1080p30 --audio voice.wav
pnpm omni render scene.ts -o out/frames/ --frames 120-150        # PNG sequence
pnpm omni presets
```

The module default-exports a composition, or a function that returns one. With `--preset`, a function receives `{ preset, aspect, width, height, fps }`; a fixed-size composition is scaled when its aspect ratio matches the preset. Relative asset paths resolve against the module's directory. `--json` prints the full render result (time per frame, fps, peak memory, encoder and fallback reason, and `audio`: loudness, true peak, normalization, mix time and speed); `omni help` lists every option.

Audio: when the composition has an audio graph (`Composition.audio`, see [audio.md](../../docs/agents/audio.md)), the render mixes it to a float WAV next to the output, muxes it (AAC in MP4, Opus in WebM, PCM with ProRes) and deletes the WAV. `--audio <file>` muxes a file instead, `--no-audio` leaves sound out, `--loudness` overrides the graph's normalization target, and GIF and PNG outputs have no audio. An output ending in `.wav` renders the mix alone (`--audio-format s16|s24|f32`, default s24).

The `bin` entry is `bin/omni.ts`, which Node 22.18+ runs directly. Exit codes: 0 on success, 1 on a render error (printed with its code, hint and doc anchor), 2 on a usage error.

API: `main(argv, io)`, `parseRenderArgs(args)`, `summary(result, cwd, audio?)`.

Docs: [docs/agents/render.md](../../docs/agents/render.md) and [docs/agents/audio.md](../../docs/agents/audio.md).
