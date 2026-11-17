# @omni/agent

The agent surface of Omni: the `omni` command line, its command framework, the MCP server, the docs index and the `omni new` scaffolds. Agents read a scene as text (`inspect`, `why`, `check`), look at it (`stills`, `sheet`), and write it (`render`, `voice`, `captions`).

```sh
pnpm omni help                                  # every command; `omni <command> --help` for its options
pnpm omni init my-video                         # a starter project that renders
pnpm omni brief init && pnpm omni brief check brief.json   # a nine-layer brief, and what is missing
pnpm omni storyboard brief.json --provider cloudflare   # scenes from the brief, with three theme proposals
pnpm omni stills --storyboard storyboard.json            # one key frame per scene that names a module
pnpm omni check scene.ts                        # compile, validation, theme contrast, glyphs, layout
pnpm omni inspect scene.ts --at 1.5             # the scene tree with resolved values, as text
pnpm omni why scene.ts title --at 1.5           # position, layout relations, visibility chain of one node
pnpm omni stills scene.ts --at 0,1.5 --width 640   # PNG key frames
pnpm omni sheet out/scene.mp4                   # one PNG of labeled frames of a video or a scene
pnpm omni render scene.ts -o out/scene.mp4 --preset 9:16-1080p30 --workers 2
pnpm omni render scene.json -o out/scene.mp4    # a JSON scene (.json); workers load it too
pnpm omni scene check scene.json                # every problem with path, code and hint, or ok
pnpm omni scene print scene.ts -o scene.json    # a TS scene as a JSON scene
pnpm omni theme check clay                      # schema and WCAG AA contrast, by id, JSON file, theme folder or module
pnpm omni theme new --brief "warm, hand-made" --provider cloudflare   # a theme module from a brief (or --image), repaired to AA
pnpm omni voice script.txt -o assets/voice.wav --provider fake   # offline; neurawaves needs NEURAWAVES_API_KEY
pnpm omni captions assets/voice.json -o out/voice.srt            # or .vtt / .ass, --karaoke, --format 9:16
pnpm omni cache info                           # the disk cache in .omni/cache: speech results and rendered chunks (`cache clear`)
pnpm omni render scene.ts -o out/scene.mp4 --disk-cache   # reuse rendered chunks; a hit is byte-identical to a miss
pnpm omni new node my-card                      # also effect, transition, check, theme, sound, pack
pnpm omni doctor                                # Node, ffmpeg, encoders, CanvasKit, fonts, a browser
pnpm omni mcp --project .                       # the MCP server on stdio
pnpm omni docs render                           # the docs index, a topic page, or an error code's entry
pnpm omni docs api llm                          # the generated API reference of a package (docs/api/, `pnpm docs:api`)
```

Voice, captions (from a script), storyboard and render print a cost estimate first and stop above USD 0.50 or 10 minutes of render time unless `--yes` (`--max-usd`, `--max-render-minutes`, `OMNI_MAX_USD`, `OMNI_MAX_RENDER_MINUTES`).

Every command takes `--json` (machine output on stdout, errors as `{ ok: false, error: { code, message, hint, docAnchor } }`) and `--help`. Exit codes: 0 done, 1 the work failed (an Omni error printed with its code, hint and doc anchor, or `check` found errors), 2 a wrong command line.

## Layout
- `src/framework/`: the command framework. `defineCommand({ name, summary, usage, args, flags, run })` with typed flags (`string`, `int`, `number`, `boolean`, `list`; `required`, `default`, `choices`, `min`, `max`), generated help, `--json`, exit codes. `createCli(commands, intro)` returns `{ main, usage }`.
- `src/cli.ts`: the command table (`COMMANDS`) and `main(argv, io)`. `src/commands/`: one file per command; `render-command.ts`, `scene-commands.ts` and `speech-commands.ts` keep the older ones.
- `src/brief/`, `src/storyboard/`, `src/cost/`, `src/model.ts`: the pipeline: brief layers and their check, storyboard generation and reading, the cost estimate and its limits, and the choice of model provider.
- `src/cache/`: the disk cache: the store (atomic entries under `.omni/cache/`), the engine fingerprint, the composition key, the speech provider wrapper and the chunked render. It uses `@omni/render` as it is.
- `scripts/`: `gen-schema.ts` writes `schema/brief.schema.json` and `schema/storyboard.schema.json` from the TS types (`pnpm -F @omni/agent gen:schema`); `gen-api.ts` writes `docs/api/` with TypeDoc and the compact renderer in `scripts/api/` (`pnpm docs:api`).
- `src/inspect/`: `resolve.ts` evaluates a scene with `prepare` and `evaluate` and reads every node's resolved props through the evaluator itself (a hidden probe node asks `ctx.prop(id, name)`), so `inspect` and `why` never re-derive a value; `createInspector(ir)` prepares once and answers for any time, and `resolveSceneState(ir, t)` is one call. `format.ts` writes the text and the `why` report. Both are browser-safe (no `node:` import, no font loader; a test checks), and `@omni/agent/inspect` exports them, with `state.ts` (the command line's `sceneState`, which waits for the Node fonts first) the only Node-side piece. The studio's inspector reads the same values.
- `src/mcp/`: the MCP server (`createMcpServer`, `serveMcp`) on `@modelcontextprotocol/sdk`, the ten tools, the `omni_exec` worker, the input checker and the project-path rule.
- `src/scaffold/`: the files of each `omni new` kind. `src/docs.ts`: the docs index and pages. `src/errors.ts`: the `OMNI_AGENT_*` codes.

API: `main(argv, io)`, `COMMANDS`, `defineCommand`, `parseRenderArgs(args)`, `parseSpeechArgs(command, args)`, `summary(result, cwd, audio?)`, `AGENT_ERRORS`.

Tests include a scan that fails when any `OMNI_*` code in the repo's source has no entry with a fix in [errors.md](../../docs/agents/errors.md), and a run of the generated tests of every `omni new` kind.

Docs: [cli.md](../../docs/agents/cli.md), [mcp.md](../../docs/agents/mcp.md), [render.md](../../docs/agents/render.md), [audio.md](../../docs/agents/audio.md), [speech.md](../../docs/agents/speech.md), [scene.md](../../docs/agents/scene.md) and [errors.md](../../docs/agents/errors.md#agent-surface-omniagent).
