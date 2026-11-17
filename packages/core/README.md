# @omni/core

The bottom layer of Omni: the composition IR and its JSON Schema, canonical JSON and BLAKE3 hashes, the node-type registry, the TS builders, keyframes, tweens, easings and closed-form springs, time operations (stagger, sequence, loop, hold, nested time remapping, speed ramps), seeded randomness, TS expressions, anchors, and `evaluate(ir, t)`, which returns a FrameState that renderers paint without evaluating anything again.

Everything is pure: frame code never reads the clock or unseeded randomness, and any time can be evaluated without earlier frames.

```ts
import { composition, rect, tween, evaluate, serialize, parse } from '@omni/core';
import { withPurityGuard } from '@omni/core/test-utils';

const ir = composition({
  id: 'demo', width: 1280, height: 720, fps: 30, duration: 2,
  children: [rect({ id: 'box', x: 640, y: 360, width: 200, height: 200, fill: '#22c55e',
    rotation: tween(0, 90, { duration: 1 }), opacity: (ctx) => 0.5 + 0.5 * Math.sin(ctx.t) })],
});
const frame = withPurityGuard(() => evaluate(ir, 0.5)); // { t, frame, width, height, ops: [...] }
const text = serialize(ir); // canonical JSON; parse(text) gives it back
```

Main exports:
- Builders: `composition`, `group`, `rect`, `ellipse`, `path`, `image`, `node`, `nest`; `keyframes`, `tween`, `spring`, `driver`, `constant`, `at`; `delay`, `speed`, `speedRamp`, `loop`, `hold`, `remap`, `stagger`, `sequence`.
- Evaluation: `evaluate`, `evaluateFrame`, `prepare` (its result also has `layoutAt(t)`), `validateComposition`; the layout hook types `LayoutPass`, `PreparedLayout`, `LayoutReader` (`registry.setLayoutPass`, used by `@omni/layout`).
- IR: `serialize`, `parse`, `hashIR`, `nodeHash`, `subtreeHash`, `canonicalJson`, `resolveAnchors`, `anchorTable`, `resolveTimeRef`.
- Building blocks: `compileEasing`, `cubicBezier`, `makeSpring`, `springFromDuration`, `rng`, `parseColor`, `mixColor`, `registerNodeType` (with `emit` and, for effect scopes, `scope`), `createRegistry`, `setPathInterpolator`, `OmniError`.
- `@omni/core/test-utils`: `withPurityGuard`.
- `@omni/core/schema/ir.schema.json`: the generated JSON Schema (`pnpm -F @omni/core gen:schema`).

Themes: a node type may declare `themeDefaults(theme)` (build one with `themedProps({ prop: 'token.key' })`) and a registry holds a theme resolver (`registry.setThemeResolver`, installed by `@omni/themes`), so a composition's `theme: { id }` reaches `ctx.theme` and the themed prop defaults; `rect`, `ellipse` and `path` take stroke width, caps, joins, dashes and rect radius from it. See [docs/agents/themes.md](../../docs/agents/themes.md).

Docs: [docs/agents/core.md](../../docs/agents/core.md) and [docs/agents/errors.md](../../docs/agents/errors.md).
