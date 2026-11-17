# How Omni uses Kiro

Omni was specified, built and checked with Kiro's own mechanisms, and it ships a Kiro power so other projects can drive Omni from Kiro. This page lists each mechanism, what it does here, and where the files are. Written for the Devpost write-up (R29).

## 1. Spec-driven development
The whole product is a Kiro spec in [`.kiro/specs/omni/`](../.kiro/specs/omni/):
- [`requirements.md`](../.kiro/specs/omni/requirements.md): numbered requirements (R1 to R29) with testable acceptance criteria.
- [`design.md`](../.kiro/specs/omni/design.md): the architecture, and section 22 lists the correctness properties P1 to P15 that become property tests.
- [`tasks.md`](../.kiro/specs/omni/tasks.md): the task list. Every task names the requirements and properties it covers, its deliverables and its "Done when" lines. Build agents work one task at a time, each in its own git worktree, and write a short entry in [`docs/progress/entries/`](progress/entries/).

## 2. Steering
[`.kiro/steering/`](../.kiro/steering/) holds four files, all `inclusion: always`:
- [`agent-loop.md`](../.kiro/steering/agent-loop.md): how an agent works here (read only the task's requirements, tests first, commit per deliverable, never push, stop when the checks pass).
- [`tech.md`](../.kiro/steering/tech.md): stack, license rules, determinism rules, secrets, machine limits.
- [`structure.md`](../.kiro/steering/structure.md): the package map and the dependency direction.
- [`product.md`](../.kiro/steering/product.md): what Omni is for, for product decisions.

[`AGENTS.md`](../AGENTS.md) at the root gives the same hard rules to any agent.

## 3. Hooks
Four project hooks in [`.kiro/hooks/`](../.kiro/hooks/) (`version: "v1"`), each running a small script from [`scripts/hooks/`](../scripts/hooks/). Command hooks read the event JSON from STDIN.

| Hook file | Trigger | What it does |
|---|---|---|
| [`check-scene-on-save.json`](../.kiro/hooks/check-scene-on-save.json) | `PostFileSave` on `.ts` and `.json` | [`check-scene.ts`](../scripts/hooks/check-scene.ts) runs `omni check` when the saved file is a scene. Fails only if the scene has problems. |
| [`guard-vendor-and-keys.json`](../.kiro/hooks/guard-vendor-and-keys.json) | `PostFileSave` | [`guard-file.ts`](../scripts/hooks/guard-file.ts) fails when a file names a voice vendor (the rule is "write Neurawaves") or holds a key pattern, with the rules of [`scan-patterns.ts`](../scripts/scan-patterns.ts). |
| [`golden-parity-reminder.json`](../.kiro/hooks/golden-parity-reminder.json) | `PostFileSave` under `packages/core/src` or `packages/render/src` | An agent hook: reminds the agent to run the golden hash tests and the browser parity check before it calls the change done. |
| [`test-touched-on-stop.json`](../.kiro/hooks/test-touched-on-stop.json) | `Stop`, with a `confirm` block | [`test-touched.ts`](../scripts/hooks/test-touched.ts) runs the tests of every package with uncommitted changes, one at a time, after the person agrees. It asks nothing when no package changed (`confirmCommand`). |

The tests that check the hook files and scripts are in [`kiro/test/hooks-schema.test.ts`](../kiro/test/hooks-schema.test.ts) and [`scripts/hooks/hooks.test.ts`](../scripts/hooks/hooks.test.ts).

## 4. The MCP server
`omni mcp` serves ten tools over stdio (docs, exec, render, stills, sheet, check, inspect, voice, assets, project), so an agent can write a scene, look at its frames and render it without leaving the chat. Anything that spends money needs `confirm: true`. See [`docs/agents/mcp.md`](agents/mcp.md) and [`packages/agent`](../packages/agent/README.md).

## 5. The power
[`kiro/power-omni/`](../kiro/power-omni/) is a Kiro power in the Agent Plugins format:

```
kiro/power-omni/
  plugin.json          manifest: name, version, description, author, keywords, license, repository
  mcp.json             one stdio server: `omni mcp`
  README.md            install steps
  skills/
    write-a-scene/SKILL.md
    render-and-check/SKILL.md
    narrate-with-cues/SKILL.md
    pick-a-theme/SKILL.md
```

Each skill is under 80 lines and points at `omni docs <topic>` for detail. To install: run `pnpm omni:link` once in the checkout (it writes a launcher `omni` into `~/.local/bin`, no root; `OMNI_BIN_DIR` picks another folder), then in Kiro choose Powers, Add Custom Power, Import power from a folder, and select `kiro/power-omni`. [`kiro/test/power.test.ts`](../kiro/test/power.test.ts) checks every field Kiro's docs require and starts `omni mcp` from the command in `mcp.json`.

## 6. Property tests
Each correctness property of design section 22 has a fast-check test (at least 200 runs, seed logged):

| Property | Test file |
|---|---|
| P1 pure evaluation, same bytes | [`evaluate.prop.test.ts`](../packages/core/src/evaluate/evaluate.prop.test.ts), [`frame-renderer.prop.test.ts`](../packages/render/src/frame-renderer.prop.test.ts) |
| P2 seek equals playback | [`evaluate.prop.test.ts`](../packages/core/src/evaluate/evaluate.prop.test.ts) |
| P3, P4 cue order and bounds | [`cues.prop.test.ts`](../packages/speech/src/align/cues.prop.test.ts) |
| P5 re-voicing | [`revoice.prop.test.ts`](../packages/speech/src/revoice/revoice.prop.test.ts) |
| P6 easings and springs | [`easing.prop.test.ts`](../packages/core/src/anim/easing.prop.test.ts), [`spring.prop.test.ts`](../packages/core/src/anim/spring.prop.test.ts) |
| P7 layout relations and safe zones | [`layout.prop.test.ts`](../packages/layout/src/layout.prop.test.ts) |
| P8 captions | [`captions.prop.test.ts`](../packages/speech/src/captions/captions.prop.test.ts) |
| P9 mixing and loudness | [`mix.prop.test.ts`](../packages/audio/src/mix/mix.prop.test.ts) |
| P10 budget cap | [`ledger.prop.test.ts`](../apps/studio/test/ledger.prop.test.ts) |
| P11 IR and JSON round trip | [`serialize.prop.test.ts`](../packages/core/src/ir/serialize.prop.test.ts), [`scene.prop.test.ts`](../packages/scene/src/scene/scene.prop.test.ts) |
| P12 joined-script reveals | [`reveal.prop.test.ts`](../packages/text/src/reveal.prop.test.ts) |
| P15 cue parser round trip | [`script.prop.test.ts`](../packages/speech/src/script/script.prop.test.ts) |

P13 (publisher) and P14 (desktop actions) belong to packages that are not built yet. Their tests arrive with those packages.

## 7. Not yet in this repo
The Crew app (R29.1, task T29) is still to come; this page will gain a section when it lands.
