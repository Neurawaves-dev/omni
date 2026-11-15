# @omni/agent

The `omni` command line. T2 shipped `omni render` and `omni presets`, T6 added sound, and T7 added `omni voice` and `omni captions`, and T18 added JSON scenes (`omni render scene.json`, `omni scene check`); the rest of the agent surface (init, check, the MCP server, the docs index, briefs and scaffolds) comes with T19.

```sh
pnpm omni render examples/spine/shapes.ts -o out/shapes.mp4
pnpm omni render examples/spine/sound.ts -o out/sound.mp4                 # mixes and muxes the audio graph
pnpm omni render examples/spine/sound.ts -o out/sound.wav --audio-format s16   # the mix alone
pnpm omni render scene.ts -o out/scene.mp4 --loudness spotify               # or --loudness -16 (LUFS)
pnpm omni render scene.ts -o out/scene.mp4 --codec h264-nvenc --workers 2 --frames 0-89
pnpm omni render scene.ts -o out/vertical.mp4 --preset 9:16-1080p30 --audio voice.wav
pnpm omni render scene.ts -o out/frames/ --frames 120-150        # PNG sequence
pnpm omni render examples/spine/narration.ts --export arabic -o out/narration-ar.mp4
pnpm omni voice script.txt -o assets/voice.wav --voice <id>       # Neurawaves; writes voice.wav and voice.json
pnpm omni voice script.txt -o out/voice.wav --provider fake       # offline, deterministic
pnpm omni voice script.txt -o out/voice.wav --provider module:/abs/path/provider.ts   # a provider module
pnpm omni captions assets/voice.json -o out/voice.srt             # or .vtt / .ass, --karaoke, --format 9:16
pnpm omni render examples/json/shapes.json -o out/shapes.mp4  # a JSON scene (.json); workers load it too
pnpm omni scene check scene.json                            # every problem with path, code and hint, or ok: N nodes, M anchors
pnpm omni presets
```

The module default-exports a composition, or a function that returns one. With `--preset`, a function receives `{ preset, aspect, width, height, fps }`; a fixed-size composition is scaled when its aspect ratio matches the preset. Relative asset paths resolve against the module's directory. `--json` prints the full render result (time per frame, fps, peak memory, encoder and fallback reason, and `audio`: loudness, true peak, normalization, mix time and speed); `omni help` lists every option.

Audio: when the composition has an audio graph (`Composition.audio`, see [audio.md](../../docs/agents/audio.md)), the render mixes it to a float WAV next to the output, muxes it (AAC in MP4, Opus in WebM, PCM with ProRes) and deletes the WAV. `--audio <file>` muxes a file instead, `--no-audio` leaves sound out, `--loudness` overrides the graph's normalization target, and GIF and PNG outputs have no audio. An output ending in `.wav` renders the mix alone (`--audio-format s16|s24|f32`, default s24).

Speech ([speech.md](../../docs/agents/speech.md)): `omni voice` reads a cue script, narrates it, and writes the WAV plus a JSON of words, cues and markers for scenes to load with `loadNarration`. `--provider` picks the voice: `neurawaves` (needs `NEURAWAVES_API_KEY` in the environment), `fake` (offline) or `module:<path>` (a provider module; a relative path resolves against the working directory; its status lines, such as costs, go to stderr). `OMNI_VOICE_PROVIDER` sets the default, else it is `neurawaves`. `omni captions` writes SRT, VTT or ASS from that JSON, or from a script it narrates in memory.

The `bin` entry is `bin/omni.ts`, which Node 22.18+ runs directly. Exit codes: 0 on success, 1 on a render or speech error (printed with its code, hint and doc anchor), 2 on a usage error.

API: `main(argv, io)`, `parseRenderArgs(args)`, `parseSpeechArgs(command, args)`, `summary(result, cwd, audio?)`.

JSON scenes ([scene.md](../../docs/agents/scene.md)): a render source ending in `.json` is compiled by `@omni/scene`; if it has problems, all of them are printed and the exit code is 1. `omni scene check --json` prints the result as JSON.

Docs: [docs/agents/render.md](../../docs/agents/render.md), [docs/agents/audio.md](../../docs/agents/audio.md) and [docs/agents/speech.md](../../docs/agents/speech.md).
