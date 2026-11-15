# @omni/agent

The `omni` command line. T2 ships `omni render` and `omni presets`; the rest of the agent surface (init, check, the MCP server, the docs index, briefs and scaffolds) comes with T19.

```sh
pnpm omni render examples/spine/shapes.ts -o out/shapes.mp4
pnpm omni render scene.ts -o out/scene.mp4 --codec h264-nvenc --workers 2 --frames 0-89
pnpm omni render scene.ts -o out/vertical.mp4 --preset 9:16-1080p30 --audio voice.wav
pnpm omni render scene.ts -o out/frames/ --frames 120-150        # PNG sequence
pnpm omni presets
```

The module default-exports a composition, or a function that returns one. With `--preset`, a function receives `{ preset, aspect, width, height, fps }`; a fixed-size composition is scaled when its aspect ratio matches the preset. Relative asset paths resolve against the module's directory. `--json` prints the full render result (time per frame, fps, peak memory, encoder and fallback reason); `omni help` lists every option.

The `bin` entry is `bin/omni.ts`, which Node 22.18+ runs directly. Exit codes: 0 on success, 1 on a render error (printed with its code, hint and doc anchor), 2 on a usage error.

API: `main(argv, io)`, `parseRenderArgs(args)`, `summary(result, cwd)`.

Docs: [docs/agents/render.md](../../docs/agents/render.md).
