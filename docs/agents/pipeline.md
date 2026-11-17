# The pipeline: brief, storyboard, stills, check, render

The order that works (research notes, design section 17): a layered **brief**, a **storyboard** of scenes, one **still** per scene, **check**, then **render**. Each step is one command and prints text first (`--json` for machines). Errors: [errors.md](errors.md#agent-surface-omniagent).

```sh
omni brief init                        # brief.json, with the nine layers
omni brief check brief.json            # every missing or thin layer, with a fix
```

## Brief
`omni brief init [file] [--title text] [--force]` writes `brief.json`. `omni brief check <brief>` lists every layer that is missing, thin or invalid, each with its path and a fix, and exits 1 until none is left. The schema is [`packages/agent/schema/brief.schema.json`](../../packages/agent/schema/brief.schema.json), generated from the TS types (`Brief` in `@omni/agent`).

| Layer | Field | What goes in it |
|---|---|---|
| 1 role | `role` | Who the agent is and what it answers for (6 words or more). |
| 2 objective | `objective` | What the piece achieves for whom (8 words or more). |
| 3 format | `format` | `aspect` (`16:9`, `9:16`, `1:1`, `4:5`), `durationSeconds` (3 to 600), and optionally `fps`, `platform`, `preset`, `sound`, `language`. |
| 4 story | `story` | `audience`, `structure`, `beats` (three or more sentences), optionally `narration`, `callToAction`. |
| 5 art direction | `artDirection` | `mood` (4 words or more), optionally `theme` (an id from `omni theme list`), `palette`, `typography`, `references`. Leave `theme` out and `omni storyboard` proposes three. |
| 6 motion language | `motionLanguage` | `rhythm` (8 words or more), optionally `easing`, `camera`, `transitions`, `bpm`. |
| 7 banned clichés | `bannedCliches` | Three or more looks or moves to avoid, each named. |
| 8 technical constraints | `technical` | `constraints` (two or more limits a check can test), optionally `packs`, `captions`, `accessibility`. |
| 9 QA loop | `qaLoop` | `steps` (three or more), `checks` (three or more things to look at in every still), optionally `maxRounds`. The research calls this the highest-value layer. |

- **missing**: absent or empty. **thin**: present but under the minimum, or still a placeholder (`TODO`, `<...>`). **invalid**: wrong type, an unknown field (with the nearest name), an unknown theme, a `preset` of another aspect.
- The template fills the layers that have a good default (role, rhythm, banned clichés from the research, technical constraints, the QA loop). You write `objective`, `story` and `artDirection`.
- `--json` gives `{ ok, layers: [{ layer, status }], findings: [{ layer, path, status, message, fix }] }`.

## Storyboard
`omni storyboard <brief> [-o storyboard.json] --provider <name>` asks a model, through `@omni/llm` structured output, to cut the brief's story into scenes. It refuses a brief with a missing or invalid layer (run `omni brief check` first), and an existing output file unless `--force`.

```sh
omni storyboard brief.json --provider cloudflare            # Muse Ember through Cloudflare REST
omni storyboard brief.json --provider fake --script replies.json   # offline, scripted replies
omni stills --storyboard storyboard.json --width 640        # one key frame per scene that names a module
```

- **Scenes**: `id` (unique, lower case with hyphens), `intent` (one sentence), `duration` (seconds), `narration`, `anchors` (`kind` is `word`, `cue`, `beat`, `marker` or `time`; `ref`; `effect`) and `assets` (`kind`, `name`). Title, format and theme are copied from the brief, so the model cannot change them. The schema is [`packages/agent/schema/storyboard.schema.json`](../../packages/agent/schema/storyboard.schema.json).
- **Checks** after the schema: unique scene ids, three different theme ids, and scene durations within 35% of the brief's. The model gets one repair request listing every problem; a second failure is `OMNI_AGENT_BAD_STORYBOARD`. Durations off by more than 10% (but within 35%) become a note in `notes`.
- **Themes**: when `artDirection.theme` is empty, the storyboard has `themeProposals`: three built-in theme ids with a one-line reason each. Pick one and set `theme` in the storyboard and the brief.
- **Providers** (`--provider`, or `OMNI_MODEL_PROVIDER`; `--model`, or `OMNI_MODEL`): `cloudflare` (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, optional `CLOUDFLARE_AI_GATEWAY`; default model `meta/muse-ember-1.0`), `openrouter` (`OPENROUTER_API_KEY`), `meta` (`MODEL_API_KEY`), `anthropic` (`ANTHROPIC_API_KEY`), `openai-compatible` (`--base-url` or `OMNI_MODEL_BASE_URL`, optional `OMNI_MODEL_API_KEY`, needs `--model`) and `fake` (`--script replies.json`: a JSON array of replies, each the reply text). Keys are read from the environment only. `--effort` is passed only when you give it.
- `--json` adds `usage`, `cost` (from the `@omni/llm` price table, `known: false` for a model with no row), `attempts`, `provider` and `model`.

### Stills per scene
`omni stills --storyboard <file>` draws one PNG for every scene that has `"scene": "path/to/scene.ts"` (relative to the storyboard file), at its `keyAt` or half its `duration`, clamped to the module's length, as `<dir>/<scene id>-<frame>.png` (`-o`, default `out/stills`). Scenes with no module are `skipped`; a module that fails to load is in `failed` with its error, the others are still drawn, and the exit code is 1. Look at the stills before `omni check` and the render.

## Cost preview
Before a paid or heavy step the command computes an estimate, **before anything is sent or rendered**, and prints it to stderr (`--json`: in the result as `estimate`). Above a limit it stops with `OMNI_AGENT_COST`, the estimate in the message, and goes on only with `--yes`. Below the limits commands run as they always did.

| Step | What is estimated | From |
|---|---|---|
| `voice`, `captions` (from a script) | characters and UTF-8 bytes of the text the provider is sent, after cue parsing and chunking | USD 15 (`standard`) or 65 (`expressive`) per million bytes, the rates known on 2026-11-15 (the studio's defaults). Override: `OMNI_SPEECH_USD_PER_MBYTE_STANDARD`, `..._EXPRESSIVE`. The fake provider and `module:` providers are not priced. |
| `storyboard`, `theme new` | input tokens (prompt, schema, brief or image; 3.5 characters per token, 1,600 per image) and output tokens (storyboard: 300 + 160 per 4 s scene; theme: 1,200; times 1 to 6 with `--effort`) | the `@omni/llm` price table, row and source shown. A model with no row is **unpriced** and needs `--yes`. One attempt: a repair request can double it. |
| `render` | frames x ms per frame, from the frame range, the size and `--workers` | the speed measured on this machine (`.omni/speed.json`, written after a render of 60 frames or more, per worker count; an unmeasured worker count uses the 1-worker speed), else a default of 40 ms per megapixel-frame (about 83 ms at 1080p; `examples/spine/shapes` measured 36 ms) |

- **Limits**: USD 0.50 and 10 minutes of render time. `--max-usd`, `--max-render-minutes` (or `OMNI_MAX_USD`, `OMNI_MAX_RENDER_MINUTES`) change them; `--yes` (`-y`) goes on above them. `--max-usd 0` asks about every priced step.
- A paid step always prints its estimate; a render prints it when it takes a minute or more or is over a limit.
- **MCP**: `omni_voice` needs `confirm: true` in every call (and carries `estimate` in its reply). `omni_render` needs `confirm: true` only when the estimate is over a limit: the error holds the estimate, ask the person, then call again with `confirm: true`.
- Estimates are rounded up and are not bills. A provider that bills more than the estimate is not stopped mid-call.
