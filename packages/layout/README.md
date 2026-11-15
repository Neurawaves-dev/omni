# @omni/layout

Layout by relation for Omni: flex containers through Yoga (`yoga-layout`, MIT), relations compiled to kiwi.js constraints (BSD-3-Clause) with required, strong, medium and weak strengths, format safe zones, a collision pass, a layout cache keyed by the BLAKE3 hash of each frame's inputs, and a layout report for checks. Depends on `@omni/core` and `@omni/text` (for text sizes). Browser-safe source.

Importing the package registers the `row`, `column`, `stack` and `grid` node types and installs the layout pass in core's default registry (`registerLayout(registry)` for another one), and adds the package to `@omni/render`'s worker modules, so parallel renders lay out too.

```ts
import { column, grid, layoutIssues, layoutReport, row, safeZone, stack } from '@omni/layout';

text({ id: 'body', text: '…', style: 'body',
  layout: { below: { to: 'title', margin: 24 }, alignX: { to: 'safe', edge: 'stretch' }, safe: true, avoid: 24 } });
row({ id: 'bars', gap: 18, align: 'end', layout: { inside: 'safe' }, children: [rect({ height: 120, layout: { grow: 1 } })] });

layoutReport(ir, 90);         // boxes, overlaps, clamped, outside, unsatisfiable, issues (OMNI_LAYOUT_*)
layoutIssues(ir);             // every frame, each issue once
safeZone(1080, 1920, 'tiktok'); // { x: 120, y: 240, width: 660, height: 1020 }
```

- Relations: `below`, `above`, `leftOf`, `rightOf`, `alignX`, `alignY` (edges, or `stretch`), `centerIn`, `inside`, `aspect`, with `margin` and `strength`. Targets: node ids, `"frame"`, `"safe"`, `"parent"`.
- Flags: `safe` (stay inside the safe zone, or be reported) and `avoid` (take part in the collision pass).
- Raw `x` and `y` win; sizes a node sets itself are fixed, sizes it leaves out flex.
- `registerSizer(type, sizer)` adds natural sizes for a pack's node types.

Topic doc: [docs/agents/layout.md](../../docs/agents/layout.md). Errors: [docs/agents/errors.md](../../docs/agents/errors.md#layout-omnilayout). Reference scene: [`examples/spine/layout.ts`](../../examples/spine/layout.ts).
