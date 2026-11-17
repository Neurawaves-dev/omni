# The Omni MCP server

`omni mcp` serves ten tools over stdio, on the official MCP TypeScript SDK (MIT). It loads documentation on demand: `omni_docs` returns the index, then one page. Errors: [errors.md](errors.md#agent-surface-omniagent). The same commands are in [cli.md](cli.md).

## Connect
```json
{ "mcpServers": { "omni": { "command": "omni", "args": ["mcp", "--project", "/path/to/project"] } } }
```
Where `omni` is not installed: `"command": "node"` and `"args": ["/path/to/omni/packages/agent/bin/omni.ts", "mcp", "--project", "..."]`. `omni mcp --tools --json` prints the tools with their input schemas. stdout carries the protocol only; library output goes to stderr.

## The project folder
Every path a tool takes (scenes, outputs, scripts) is relative to `--project` (default: the current folder) and must stay inside it, symlinks included: anything else is `OMNI_AGENT_PROJECT_PATH`. Scenes import `@omni/*` from the project's own `node_modules`, so run `omni init` first (it links them). Tool calls run one at a time, so a render never races another for the machine.

## The ten tools
| Tool | Arguments | Returns |
|---|---|---|
| `omni_docs` | `topic?` | The index; a topic page (`core`, `render`, `speech`, ...); or the entry of an error code (`OMNI_CORE_BAD_ID`). |
| `omni_exec` | `code` + `language` (`ts` or `json`), or `path`; `timeoutMs?`, `memoryMb?`, `frames?` | Compile errors and the check summary of a scene, run in a worker thread. Try code here before you save it. |
| `omni_render` | `scene`, `output?`, `frames?` (`0-89`), `preset?`, `workers?` (1 or 2), `noAudio?`, `diskCache?`, `confirm?` | Writes the video, WAV or PNG frames; returns the render summary (time per frame, encoder, audio). |
| `omni_stills` | `scene`, `at` (seconds), `width?` (640), `output?`, `inline?` | PNG key frames, written and returned as images, with their frame hashes. |
| `omni_sheet` | `source` (scene or video), `frames?` (9), `at?`, `cols?`, `width?`, `output?`, `inline?` | One labeled PNG, written and returned as an image. |
| `omni_check` | `scene`, `frames?` | Compile, validation, theme contrast, glyphs and layout problems, collected. |
| `omni_inspect` | `scene`, `at?`, `id?`, `under?`, `depth?`, `children?` | The scene tree as text with resolved values; with `id`, why that node is where it is and whether it is visible. |
| `omni_voice` | `script` or `scriptPath`, `output`, `provider?`, `voice?`, `lang?`, `speed?`, **`confirm: true`** | A narration WAV with its word timings JSON. |
| `omni_assets` | `kind?` (`themes`, `fonts`, `sounds`, `formats`, `files`) | What you can use, including the media files under the project's `assets/`. |
| `omni_project` | none | The project's name, scene files, outputs and linked Omni packages. |

Every reply has text for you to read and `structuredContent` (the same data as JSON). A failed call is a result with `isError: true` whose text is `error <CODE>: ...` and a hint, as in the CLI. Wrong arguments list every problem (`OMNI_AGENT_USAGE`): the input schemas have `additionalProperties: false`.

## Money: `confirm`
`omni_voice` is the one tool that can spend money (the Neurawaves provider is a paid API). It needs `confirm: true` in every call, including with `provider: "fake"`; without it the call fails with `OMNI_AGENT_CONFIRM` and a line saying what it would do. Ask the person, then call again with `confirm: true`. `provider` is `neurawaves` or `fake` (offline); `NEURAWAVES_API_KEY` is read from the server's environment and never appears in a reply. The spoken text passes the content word-list guard. `omni_render` stops before it starts when its render-time estimate is over the limit (10 minutes, `OMNI_MAX_RENDER_MINUTES`) with `OMNI_AGENT_COST`; ask the person, then pass `confirm: true`. See [pipeline.md](pipeline.md#cost-preview).

## `omni_exec`
- The scene runs in a worker thread with a time limit (`timeoutMs`, default 20000, at most 60000) and a heap limit (`memoryMb`, default 512, at most 2048). Going over is `OMNI_AGENT_EXEC_TIMEOUT` or `OMNI_AGENT_EXEC_LIMIT`.
- The worker has a scrubbed environment: `PATH`, `HOME` and the ffmpeg and browser variables only, so a scene cannot read API keys. It limits time and memory; it is not a file or network sandbox, so it still runs with the server's file access.
- `code` is written to `.omni/exec/` in the project for the run and deleted after, so imports resolve the way they do for `scene.ts`. Console output of the scene comes back in `logs` (8 KB at most). Paths in messages read `(inline ts scene)`.
- JSON scenes go through the same worker. A broken scene is a normal reply with `ok: false` and `problems`, not an error.

## A typical loop
1. `omni_project`, then `omni_docs` for the topic you need.
2. `omni_exec` with the scene text until `ok: true`; save it as `scene.ts`.
3. `omni_inspect` at the moments that matter, and `omni_stills` or `omni_sheet` to look.
4. `omni_check`, then `omni_render` with `frames: "0-29"` before the full render.
