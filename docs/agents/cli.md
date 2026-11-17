# The `omni` CLI

One command per job, text first. Every command takes `--json` (machine output on stdout, errors included) and `--help`. `omni help` lists them; `omni help <command>` or `omni <command> --help` shows one command's options. Errors: [errors.md](errors.md#agent-surface-omniagent).

```sh
pnpm omni <command> ...        # in the Omni checkout; `omni` where it is installed
```

## Exit codes and errors
- `0` done. `1` the work failed: an Omni error, or `check` found errors. `2` the command line is wrong.
- An error prints `error <CODE>: <message>`, `hint: <fix>` and `see docs/agents/errors.md#<code>`. With `--json` it is `{ "ok": false, "error": { code, message, hint, docAnchor } }` on stdout. `omni docs <CODE>` prints the catalog entry.
- Scene problems are collected, not thrown one at a time: `check` and `scene check` list every one with its path.

## Commands
| Command | What it does |
|---|---|
| `init [dir]` | A starter project (`scene.ts`, `package.json`, `README.md`) that renders as it is. Links the `@omni` packages from this checkout into `node_modules`. `--force` overwrites. |
| `docs [topic\|OMNI_CODE]`, `docs api [package]` | The one-page index, one topic page, or one error entry; the generated API reference (signatures from TSDoc) of one package, opened only when asked. See [pipeline.md](pipeline.md#api-reference). |
| `brief init [file]`, `brief check <brief>` | A brief template with the nine layers; every missing or thin layer with a fix. See [pipeline.md](pipeline.md). |
| `storyboard <brief> -o file` | A brief becomes scenes (intent, duration, anchors, assets) through a model; three theme proposals when the brief names none. See [pipeline.md](pipeline.md). |
| `cache info`, `cache clear [speech\|chunks\|all]` | What the disk cache in `.omni/cache/` holds, and deleting it. Speech results are cached by `voice` and `captions`; `render --disk-cache` caches rendered chunks. See [pipeline.md](pipeline.md#caches). |
| `check <scene>` | Compile errors, IR validation, theme contrast, missing glyphs, layout problems on `--frames n` sampled frames (default 9). Exit 1 on any error. |
| `stills <scene> --at 0,1.5` | PNG key frames in `-o dir` (default `out/stills`), named `<id>-<frame>.png`, with the frame hash. `--width px` scales down. `stills --storyboard file` draws one frame per storyboard scene that names a scene module. |
| `sheet <video\|scene>` | One PNG of `--frames n` labeled frames (default 9, `--cols 3`, `--width 480`), or the times in `--at`. Videos need ffmpeg. |
| `inspect <scene> --at <t>` | The scene tree as text with resolved values. `--under id`, `--depth n`, `--children n` shorten it. |
| `why <scene> <id> --at <t>` | One node: position, layout relations, visibility and opacity chain. |
| `render <scene> -o <file>` | MP4, MOV, WebM, GIF, WAV or PNG frames. See [render.md](render.md). |
| `scene check <file.json>` | Every problem of a JSON scene. `scene print <scene.ts>` writes a TS scene as JSON. See [scene.md](scene.md). |
| `theme list`, `theme show <id>`, `theme check <id\|file.json\|folder\|module>` | The registered themes; one theme's tokens; schema and WCAG AA contrast of an id, a JSON file, a theme folder or a theme module. See [themes.md](themes.md). |
| `theme new --brief "..."` or `--image <file>` | A model makes a theme from a brief or a reference image, repaired to AA, written as a theme module. See [pipeline.md](pipeline.md#theme-new). |
| `voice <script> -o <wav>`, `captions <script\|json> -o <srt\|vtt\|ass>` | Narration and captions. See [speech.md](speech.md). |
| `presets` | The output formats for `--preset`. |
| `new <kind> <name>` | A scaffold with a passing test (below). |
| `doctor` | Node, ffmpeg and encoders, CanvasKit, fonts, a browser for parity. Exit 1 when a required piece is missing. |
| `mcp` | The MCP server on stdio. See [mcp.md](mcp.md). |

Scenes are `.ts` modules that default-export a composition (or a function that returns one; `--export name` picks a named export) and `.json` scenes. Relative asset paths resolve against the scene's folder.

## Reading a scene as text
`inspect` evaluates the scene with the same `prepare` and `evaluate` a render uses, so animation, expressions, time operations and layout are already applied.
```
scene hello: 1280x720 @ 30 fps, 3 s, theme clay
t=1.5 s (frame 45): 6 nodes, 5 draw ops
root group pos=(0,0)
  title text pos=(640,320) width=1000 fill=#30231b text="Hello, Omni"
  bar rect pos=(640,450) width=520 height=8 fill=#bd5833
  ghost rect pos=(320,100) fill=#ef4444 [hidden: visible is false]
```
- `pos` is where the node's origin lands on the canvas. Only props that differ from the default are shown. `layout:x,y` means the layout pass set those props at this time; `!OMNI_LAYOUT_...` marks a layout issue on the node.
- `... 16 more under dots (ellipse x16): a to b` summarizes siblings past `--children`. `--json` always has every node and every prop.
- `why` ends with the chain, root first, so a hidden node shows which ancestor hides it: `outer is outside its window [1, 3) at its local t=0.5`.

## `omni new`
`omni new <kind> <name> [--dir folder] [--force]` writes `<folder>/<name>/index.ts`, `README.md` and `index.test.ts`, and adds `export * as <name> from './<name>/index.ts'` to `<folder>/index.ts`: the registry folder, which a scene imports to load everything made this way.

| Kind | Default folder | What `index.ts` has |
|---|---|---|
| `node` | `nodes/` | `registerNodeType` with a props table and `emit`, plus a builder |
| `effect` | `effects/` | a `ShaderEffect` (SkSL) registered with `registerEffect`: gives `fx.<name>` and `adjust.<name>` |
| `transition` | `transitions/` | a named wrapper over `transition()` from `@omni/vector` |
| `check` | `checks/` | `{ id, title, run(ir) => issues }`, pure |
| `theme` | `themes/` | `defineTheme(..., { aa: true })` from a built-in, then `registerTheme` |
| `sound` | `sounds/` | a validated synth recipe |
| `pack` | `packs/` | a package (`@omni/pack-<name>`) with a themed node type; in the checkout use `--dir packages/packs` |

Names are lower case letters, digits and hyphens. The generated test passes as written (effects and transitions draw a frame to prove it). `kind` also accepts `node-type` and `sound-preset`.

## Machine use
- Prefer `--json`: every result is a JSON object, except `presets` and `theme list`, which print arrays.
- Nothing in these commands reads the wall clock inside frame code. `stills --json` hashes are the render hashes, so equal hashes mean equal frames.
- `voice`, `captions` (from a script), `storyboard`, `render` and `theme new` print an estimate first and stop above USD 0.50 or 10 minutes of render time unless `--yes` ([pipeline.md](pipeline.md#cost-preview)).
- `voice` and `captions --provider neurawaves` call a paid API (`NEURAWAVES_API_KEY` from the environment); `--provider fake` is offline.
