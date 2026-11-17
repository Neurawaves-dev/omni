# @omni/scene

Declarative JSON scenes for Omni, and the safe expression language they use. A JSON scene mirrors the TS builders one to one (`{ "type": "rect", ...props }` is `rect({ ... })`) and compiles to the same IR, so it renders the same frames. Small models and live mode drive Omni this way. Pure TypeScript, browser-safe; depends on `@omni/core` and `@omni/audio`.

Importing the package installs the `omni` expression language in core's default registry (`registerScene(registry)` for another one).

```ts
import { compileScene, compileExpr, printScene, sceneText, sceneSchema } from '@omni/scene';
import { loadScene } from '@omni/scene/node'; // Node: text, layout and captions installed, narration files read

const result = compileScene(json);            // { ok, ir, nodes, anchors } or { ok: false, errors }
for (const e of result.ok ? [] : result.errors) console.log(e.code, e.path, e.message, e.hint);
const scene = printScene(ir);                 // IR to JSON; compileScene(scene) gives the same IR bytes (P11)
const fn = compileExpr('lerp(0, 100, ease("cubic-out", t))'); // (ctx) => value, for core
```

- Compiler: every problem collected, each with a JSON path (`children[2].fill`), an `OMNI_SCENE_*` code and a fix hint; typos suggest the nearest name. Props are checked against the registry's prop definitions, so new node types need no code here. Core's and layout's problems are mapped back to JSON paths.
- Expressions: a hand-written Pratt parser with positioned errors, a canonical printer, and a closure interpreter. Whitelisted functions only, no member access, no `eval`; host values are copied in. `rng`, `noise` and `wiggle` are seeded through core's `rng(seed, node, prop)`.
- Per-type code: `registerNodeBuilder` for types whose TS builder does more than `node()` (text checks styles; captions builds keyframes from a narration). `@omni/scene/speech` adds narrations, cue times and voice clips.
- Schema: `schema/scene.schema.json`, generated from `src/scene/types.ts` (`pnpm -F @omni/scene gen:schema`); `sceneSchema(registry)` adds every registered type's props.
- CLI: `omni scene check scene.json` and `omni render scene.json` (`@omni/agent`).

Themes: `theme: { "id": "clay" }` is checked against the registered themes (an unknown id is an error at `theme.id`), and expressions read tokens with `theme('color.accent')` ([docs/agents/themes.md](../../docs/agents/themes.md)).

Topic doc: [docs/agents/scene.md](../../docs/agents/scene.md). Errors: [docs/agents/errors.md](../../docs/agents/errors.md#scene-omniscene). Reference scenes: [`examples/json/`](../../examples/json/).
