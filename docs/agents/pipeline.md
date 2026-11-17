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
