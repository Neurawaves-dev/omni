# @omni/core

The IR, the time model, props and animation, anchors, seeded randomness, and `evaluate(ir, t)`. Pure TypeScript with one runtime dependency (`@noble/hashes`); it runs in Node and browsers. Errors: [errors.md](errors.md).

## Build approach (whole monorepo)
Packages ship TypeScript source. `exports` points at `src/*.ts`, so there is no build step: Vitest, `tsc --noEmit` and Node (22.18 or newer, which strips types natively) all read the source. Rules that keep this working:
- Relative imports end in `.ts`; type-only imports use `import type` (`verbatimModuleSyntax`).
- Only erasable syntax (`erasableSyntaxOnly`): no `enum`, `namespace` or constructor parameter properties.
- Node built-ins are banned in `packages/core/src` (Biome `noNodejsModules`), so core stays browser-safe.
- Publishing to npm will need a compile step to `dist/`; that waits until we publish.

## Quick start
```ts
import { composition, group, rect, tween, spring, keyframes, stagger, at, evaluate } from '@omni/core';
const ir = composition({
  id: 'intro', width: 1920, height: 1080, fps: 30, duration: 6, seed: 7,
  anchors: { area: { kind: 'word', ref: 'area', time: 2.4, end: 2.8 } },
  children: [
    group({ id: 'cards', opacity: tween(0, 1, { duration: 0.4 }), children: stagger(
      [0, 1, 2].map((i) => rect({ x: 480 + i * 480, y: spring(700, 540, { duration: 0.6, bounce: 0.2 }),
        width: 360, height: 220, radius: 24, fill: '#1f2937', rotation: (ctx) => Math.sin(ctx.t) * 3 })), 0.12) }),
    rect({ id: 'mark', x: 960, y: 900, height: 8, fill: '#f59e0b',
      width: tween(0, 600, { start: at('area'), duration: 0.5, easing: 'cubic-out' }) }),
  ],
});
const frame = evaluate(ir, 2.6); // FrameState: a flat draw list
```

## IR (`src/ir/types.ts`, schema in `schema/ir.schema.json`)
- `Composition`: `irVersion: 1`, `id`, `width`, `height`, `fps: { num, den }`, `durationFrames`, `seed` (uint32), `root`, `nodes`, `anchors`, `assets`, `audio` (owned by `@omni/audio`), optional `theme` (`{ id }`, or `{ id, tokens }` with an inline theme definition).
- `Node`: `id`, `type`, `parent`, `children`, `props`, optional `window`, `time` (time ops), `layout`, `meta`.
- A prop is a constant JSON value or an animation object with `kind`: `keyframes`, `tween`, `spring`, `expr`, `driver`, or `const` (wraps a constant object that has its own `kind` key).
- Times are seconds. The frame index is the canonical key: `t = frame * den / num`. `evaluateFrame(ir, frame)` uses it.
- Ids: explicit ids are one segment (`[A-Za-z0-9_][A-Za-z0-9_.:-]*`). Anonymous nodes get `parent/type-n` (`root/rect-0` is the first anonymous rect under root).
- `pnpm -F @omni/core gen:schema` regenerates the schema; a test fails when it is stale.

## Space and transforms
- Canvas origin top-left, y down, pixels. `rect`, `ellipse` and `image` are centered on their local origin; `path` uses its own coordinates.
- Common props on every type: `x, y, rotation (deg, clockwise), scale, scaleX, scaleY, skewX, skewY, originX, originY, opacity, visible, zIndex, blend`.
- Local matrix = `T(x+originX, y+originY) · R · Skew · S · T(-originX, -originY)`: the origin is the pivot and moving it does not move the node. World = parent world · local.

## Built-in node types
| type | own props (defaults) |
|---|---|
| group | `clip` (null; `{shape:'rect'|'ellipse', x, y, width, height, radius?}` or `{shape:'path', d, fillRule?}`) |
| rect | `width, height` (100), `radius` (0 or `[tl,tr,br,bl]`), `fill` (null), stroke props |
| ellipse | `width, height` (100), `fill`, stroke props |
| path | `d` (''), `fillRule` ('nonzero'), `fill`, stroke props |
| image | `asset` (id in `assets`), `width, height` (null = asset size), `fit` (fill, contain, cover, none), `sampling` (linear) |

Stroke props: `stroke` (paint, null), `strokeWidth` (1), `strokeCap`, `strokeJoin`, `strokeMiter` (4), `dash` ([]), `dashOffset`, `trimStart` (0), `trimEnd` (1), `trimOffset`. Paints: a color (`#rgb[a]`, `#rrggbb[aa]`, `rgb()`, `hsl()`, `oklch()`, CSS names, `[r,g,b,a]` in 0..1) or `{type:'linear', from, to, stops}`, `{type:'radial', center, radius, stops}`, `{type:'conic', center, angle, stops}` in local coordinates. A conic `angle` is degrees, 0 pointing up and turning clockwise, as in CSS; gradients interpolate in premultiplied sRGB (drawing rules: [render.md](render.md)).

## Animation
- `keyframes([[t, v], [t, v, easing], ...])`: an easing shapes the segment that arrives at its keyframe; default linear. Values hold before the first and after the last keyframe.
- `tween(from, to, { start, duration, easing })`: default easing `cubic-in-out`.
- `spring(from, to, { stiffness, damping, mass, velocity } | { duration, bounce })`: closed form for under-, critically and over-damped springs. It snaps to `to` at its settle time, after which |progress - 1| stays below `precision` (1e-4).
- Easings: `linear, hold, ease, ease-in, ease-out, ease-in-out`, `{sine,quad,cubic,quart,quint,expo,circ,back,elastic,bounce}-{in,out,in-out}`, `{name:'cubic-bezier', points}`, `{name:'steps', count, position}`, `{name:'back-out', overshoot}`, `{name:'elastic-out', amplitude, period}`. All give exactly 0 at 0 and 1 at 1.
- Numbers interpolate linearly; colors in premultiplied OKLab; paints of the same type and stop count blend, and `null` fades in or out; booleans, enums and strings switch at the end of a segment. Results are clamped (opacity 0..1, sizes >= 0).

## Time
- Each node has a local timeline: its parent's local time passed through its `time` ops, in order: `shift {by}`, `rate {rate}`, `ramp {points:[{at, speed}]}`, `loop {period, mode?, count?}`, `hold {at, duration}`, `remap {frames}`.
- A node's keyframes, tweens, springs, expressions (`ctx.t`) and `window` all use its local time, so they move with its time ops. `window: [start, end)` hides the node and its subtree outside that range.
- Helpers return new specs: `delay`, `speed`, `speedRamp`, `loop`, `hold`, `remap`, `stagger(nodes, each, { from, start, easing })`, `sequence([[node, duration], ...], { gap })`, and `nest(composition, { id, start, rate, time, window, clip, x, y })`, which inlines a whole composition under a group with ids prefixed `id/`.

## Anchors
- `anchors: { w5: { kind: 'word', ref: 'area', time: 2.4, end: 2.8 } }`. A TimeRef is seconds or `{ anchor, edge?: 'start'|'end', offset? }` (`at('w5', { edge: 'end' })`).
- Anchor times are composition time unless `scope` names a node, whose local timeline they are measured in (nested compositions scope theirs to the nest group). References map forward through the time ops between the scope and the use.
- `resolveAnchors(ir, { word, beat, marker, event })` fills missing times through resolver hooks (speech and beat resolvers come in later packages). Every reference is resolved by `prepare`, so `OMNI_CORE_UNRESOLVED_ANCHOR` and `OMNI_CORE_UNKNOWN_ANCHOR` are thrown before any frame, at any t.

## Expressions and drivers
- Any function prop is a TS expression: `(ctx) => value`. `ctx` has `t` (local), `time`, `frame`, `fps`, `duration`, `width`, `height`, `node`, `props` (this node, lazy), `prop(id, name)`, `anchors.time(id, edge?)` / `has` / `resolve` (local seconds), `rng`, `theme` (the flat theme tokens of the composition's `theme.id`, or what `prepare(ir, { theme })` got, else `{}`; see [themes.md](themes.md)).
- Expressions must be pure. `ctx.rng` is `rng(seed, nodeId, prop)` restarted on every call, so values are stable over time; use `ctx.rng.fork(ctx.frame)` for per-frame values. Cycles throw `OMNI_CORE_EXPR_CYCLE`.
- Inside a nested composition, `ctx.prop` and `ctx.anchors` accept the inner names.
- Serialization keeps `{ kind: 'expr', lang: 'ts', src }` and drops the function; evaluating parsed TS expressions throws `OMNI_CORE_EXPR_UNBOUND`.
- Other expression languages plug in with `registry.registerExprLanguage({ lang, compile(src, path) })`; `prepare` compiles each `{ kind: 'expr', lang, src }` through it once. `@omni/scene` installs `lang: 'omni'`, the JSON expression language ([scene.md](scene.md)). `composition({ ..., check: false })` skips validation, for tools that collect every problem with `validateComposition`.
- `driver(source, fallback)` binds a prop to a live stream: `evaluate(ir, t, { drivers: { [source]: { times, values } } })` holds the latest sample at or before t (composition time).

## Randomness
`rng(seed, nodeId, prop)` is PCG32 seeded from BLAKE3 of the three, so adding a node never changes another node's randomness. Helpers: `next, uint32, range, int, chance, pick, normal, fork`.

## evaluate and FrameState (`src/frame-state.ts`)
- `evaluate(ir, t, opts)` = `prepare(ir, opts).evaluate(t)`. `prepare` validates and compiles once (all TimeRefs to seconds, values normalized, easings and springs compiled); the result holds no state between calls, so seeking never depends on playback history.
- `FrameState = { t, frame, width, height, ops }`, ops in painter's order: `rect`, `ellipse`, `path`, `image`, `custom` leaf ops carry `matrix` (world), local geometry, resolved `fill` and `stroke`, `opacity` and `blend`. `begin`/`end` pairs wrap a subtree that needs a layer (group opacity < 1 or a blend mode) or a `clip` (with the clip's world matrix). Images carry `dst` and `srcRect` with the fit already applied.

## IR utilities
`serialize` (canonical JSON: sorted keys, normalized numbers), `parse` (validates and freezes), `hashIR`, `nodeHash` (Merkle) and `subtreeHash` (BLAKE3 cache key including seed, fps, ancestor time ops, referenced anchors and assets; subtrees with expressions also include the whole IR hash). TS expressions hash by source text, so keys for those subtrees hold within one run only. `validateComposition(ir)` returns every problem without throwing.

## Node-type registry
`registerNodeType({ type: 'chart.bar', props: { value: { type: { kind: 'number' }, default: 0 } }, emit: (ctx) => ({ op: 'custom', kind: 'bar', ... }) })`, or `createRegistry()` for an isolated one passed as `{ registry }`. Prop kinds: `number (min, max)`, `bool`, `string`, `enum`, `color`, `paint`, `numbers`, `radius`, `clip`, `json`. A `string` or `json` kind may carry `interpolate(a, b, u)` (otherwise it switches at the end of a segment); `@omni/math` uses it to morph TeX and to blend `values` objects number by number. `PATH_DATA` (the kind of `path.d`) uses the interpolator installed with `setPathInterpolator`, which `@omni/vector` sets to its morph.

A node type may also define `scope(ctx) => { kind, data, mode? }`: its ops are wrapped in a `begin` op with `fx: { kind, data, split }`, drawn by a scope drawer in the renderer. Modes: `wrap` (the content is one input), `split` (each direct child is an input), `below` (the parent's earlier content is the input). Masks, transitions, effects and adjustment layers use it ([vector.md](vector.md#how-scope-effects-work-core-and-render)).

A registry also holds one theme resolver (`registry.setThemeResolver(resolve)`; `@omni/themes` installs its own). `prepare` resolves the composition's `theme.id` (or, when it has `theme.tokens`, the inline theme definition, passed as the resolver's second argument) through it (or takes `prepare(ir, { theme })`) into `plan.theme`, the flat token record `ctx.theme` shows. A node type may declare `themeDefaults(theme)`, usually built with `themedProps({ fill: 'color.ink', strokeWidth: 'shape.stroke.regular' })`: the prop defaults the theme sets. They apply only when the composition has a theme, and a node's own value wins; `rect`, `ellipse` and `path` use it for stroke width, caps, joins, dashes and (rect) radius. Without a theme the hook is never called. An unknown theme id is `OMNI_THEME_UNKNOWN` at `theme.id`; a composition with a theme and no resolver ignores the theme ([themes.md](themes.md)).

A registry also holds one layout pass (`registry.setLayoutPass(pass)`; `@omni/layout` installs its own). `prepare` compiles it into `plan.layout`, which owns some props of some nodes; evaluation solves it once per frame, the first time an owned prop is read, and the pass reads inputs through `authored(node, prop)`. `prepared.layoutAt(t)` returns the solution with whatever report the pass adds ([layout.md](layout.md)).

## Tests
- `withPurityGuard(fn)` from `@omni/core/test-utils` makes `Date.now`, `new Date()`, `performance.now`, `process.hrtime`, `Math.random`, `crypto` randomness and timers throw `OMNI_CORE_IMPURE` while `fn` runs, and fails even if `fn` swallowed the error. Use it around evaluate and draw in every package.
- Property tests use `checkProperty` (`packages/core/test/property.ts`): at least 200 runs, and failures print the seed. Rerun with `OMNI_FC_SEED=<seed> OMNI_FC_PATH=<path>`.
