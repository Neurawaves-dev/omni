# @omni/layout

Place nodes by relation instead of by pixel: flex containers (Yoga), relations solved as constraints (kiwi.js, Cassowary) with strengths, format safe zones, a collision pass, a cache keyed by the hash of each frame's inputs, and a per-frame layout report for checks. Errors: [errors.md](errors.md#layout-omnilayout). Reference scene: `examples/spine/layout.ts`.

## Quick start
```ts
import { composition, rect } from '@omni/core';
import { stack } from '@omni/layout';   // importing registers row, column, stack, grid and the layout pass
import { text } from '@omni/text';
export default composition({ id: 'card', width: 1080, height: 1920, fps: 30, duration: 4, children: [
  text({ id: 'title', text: 'Layout by relation', style: 'display',
    layout: { alignX: { to: 'safe', edge: 'stretch' }, alignY: { to: 'safe', edge: 'top' }, safe: true, avoid: 24 } }),
  text({ id: 'body', text: 'Say where things go.', style: 'body',
    layout: { below: { to: 'title', margin: 28 }, alignX: { to: 'title', edge: 'left' }, safe: true, avoid: 24 } }),
  stack({ id: 'caption', padding: [16, 28, 16, 28], fill: '#020617', radius: 18,
    layout: { alignX: { to: 'safe', edge: 'stretch' }, alignY: { to: 'safe', edge: 'bottom' }, safe: true, avoid: 24 },
    children: [text({ id: 'line', text: 'Captions sit in the safe zone', style: 'caption', align: 'center', fill: '#fff' })] }),
] });
```
Leave out `x` and `y`: layout sets them. Text needs `await textReady()` before plain `evaluate()` or `layoutReport()` (render does it for you).

## Model
- Layout space is canvas pixels with rotation, scale and skew ignored, like CSS transforms: animate `scale` or `rotation` freely, layout does not move. Every box has an anchor where the node's local origin sits: the center for rect, ellipse, image, group and containers; `anchorX`, `anchorY` for text; the top-left for path.
- A node takes part when it is a container, sits in one, or has a `layout`. Nodes a relation names are read as fixed boxes even when they take no part.
- **Raw `x` and `y` win.** A node that sets `x` (or `y`) keeps it; a container child that sets either leaves the flow.
- **Sizes:** a size prop the node sets itself is fixed; one it leaves out is flexible: it starts at its natural size (rect 100x100, an image's asset size, text's shaped box, a container's content) and yields only to required relations. Text and containers re-measure at the width they get (text re-wraps), up to 4 rounds. Groups and paths take `layout: { width, height }` as their box (0 when left out).
- Nodes with nothing placing them on an axis are centered in their parent's box, or the frame.
- Layout follows animation: inputs (sizes, raw positions, text, container props) are read at every frame, so a relation to a moving or growing node follows it. Expressions may read laid-out props of other nodes (`ctx.prop('card', 'x')`); a size or position that layout reads may not depend on one it sets (`OMNI_CORE_EXPR_CYCLE`).
- Layout does not depend on visibility: hidden nodes keep their place, so nothing jumps when they appear. Only the collision pass skips nodes outside their window or with `visible: false`.

## Relations (`layout` keys)
| key | holds | edge |
|---|---|---|
| `below: t` | top = t.bottom + margin | |
| `above: t` | bottom = t.top - margin | |
| `leftOf: t` | right = t.left - margin | |
| `rightOf: t` | left = t.right + margin | |
| `alignX: t` | the chosen vertical edges match (margin shifts) | `left`, `center` (default), `right`, `stretch` (both edges: same width) |
| `alignY: t` | the chosen horizontal edges match | `top`, `center` (default), `bottom`, `stretch` |
| `centerIn: t` | centers match | |
| `inside: t` | each edge at least `margin` in from t's | |
| `aspect: r` | width = r x height; keeps the width and derives the height, unless only the height is set | |

- A target `t` is a node id, `"frame"` (the canvas), `"safe"` (the safe zone) or `"parent"` (the parent's box; the frame at the root). Give a relation as `t` or `{ to, margin?, strength?, edge? }`.
- `margin` (node level, default 0) is the gap of below, above, leftOf, rightOf and inside; alignments use only their own `margin`, as an offset. `strength` (node level, default `"required"`) applies to every relation the node does not override.
- **Strengths:** `required` always holds; `strong`, `medium`, `weak` (Cassowary weights 1e6, 1e3, 1) bend in that order. Internal strengths: natural sizes 1e7 (text heights 1e8), the soft safe zone 5e6, collision separations 2e6, default centering 0.1.
- A required relation that conflicts with earlier ones (relations are added in node order, then key order as in the table), a fixed size or a raw position is reported `OMNI_LAYOUT_UNSATISFIABLE` and applied as strong.

## Containers
`row`, `column`, `stack`, `grid` from `@omni/layout`. Every container is centered on its origin and can draw a background: `fill`, `stroke`, `strokeWidth`, `radius`.
| prop | default | meaning |
|---|---|---|
| `gap` | 0 | space between children |
| `padding` | 0 | number or `[top, right, bottom, left]` |
| `width`, `height` | null | null sizes to the content; layout writes the laid-out size back when you leave them out |
| `minWidth`, `maxWidth`, `minHeight`, `maxHeight` | null | limits when the size is left out |
| `direction` | ltr | `rtl` lays rows from the right |
| `align` | stretch | row, column: cross axis (CSS align-items: start, center, end, stretch); stack, grid: vertical place in the cell |
| `justify` | start / stretch | row, column: main axis (start, center, end, between, around, evenly); stack, grid: horizontal place in the cell (default stretch) |
| `wrap` | false | row, column: wrap onto more lines |
| `columns` | 2 | grid: cells per row; rows are as tall as their tallest child |

- Children take `layout: { grow, shrink (default 1), basis, alignSelf, margin, aspect }`. Relations on a child are an error (`OMNI_LAYOUT_IN_FLOW`); relations *to* a child are fine.
- A stack is as large as its largest child; children that leave a size out stretch to it, which makes background rects and centered labels easy.
- Containers can be placed by relations like any node; their children follow.

## Safe zones and flags
- `safe: true` keeps the node inside the safe zone (required). If it cannot fit, it is pulled in as far as it can and reported `OMNI_LAYOUT_UNSAFE`; a node the zone moved is reported `OMNI_LAYOUT_CLAMPED` (info). Required relations are never broken to stay safe.
- `avoid: true | gap` puts the node in the collision pass: shown, overlapping avoid nodes (not ancestor and descendant) are separated along the shorter overlap, the minimum translation vector, up to 8 passes. Overlap left over is reported `OMNI_LAYOUT_OVERLAP`.
- The safe zone is the root's `layout.safeZone` (a preset id or `{ x, y, width, height }`), else the default for the canvas's aspect. `safeZone(width, height, zone?)` gives the rectangle; `SAFE_ZONES` lists the presets with sources.

| preset | aspect | margins (top, right, bottom, left) | at 1080x1920 or 1920x1080 | source, checked 2026-11-15 |
|---|---|---|---|---|
| tiktok | 9:16 | 12.5%, 27.8%, 34.4%, 11.1% | 240, 300, 660, 120 px | [TikTok In-Feed ad specs](https://ads.tiktok.com/resources/help/article/tiktok-auction-in-feed-ads) (updated June 2026) ship safe-zone files without figures; [Clear Cortex](https://clear-cortex.com/insights/tiktok-safe-zones) measured 160, 440, 80 px on 720x1280, right 200 px over the lower 720 px. Omni keeps the wider right margin everywhere. Measured, not official |
| reels | 9:16 | 14%, 6%, 35%, 6% | 269, 65, 672, 65 px | [Meta Ads Guide, Instagram Reels](https://www.facebook.com/business/ads-guide/update/video/instagram-reels). Official |
| shorts | 9:16 | 15%, 17.8%, 35%, 4.4% | 288, 192, 672, 48 px | [Google Ads Help 9128498](https://support.google.com/google-ads/answer/9128498) shows a template image; pixels measured by [bundle.social](https://bundle.social/tools/safe-zone-checker). Measured |
| vertical (9:16 default) | 9:16 | the largest of the three on each edge | 288, 300, 672, 120 px (660x960) | derived |
| square, portrait | 1:1, 4:5 | 5% each | | Meta asks to keep bottom and side edges of feed ads clear ([help 980593475366490](https://www.facebook.com/business/help/980593475366490)) without figures; EBU graphics-safe used. Unverified |
| youtube, linkedin, x, landscape (16:9 default) | 16:9 | 5% each | 54, 96, 54, 96 px | no platform figure for 16:9 overlays; [EBU R 95](https://tech.ebu.ch/docs/r/r095.pdf) v1.1 (June 2017) graphics-safe area. Platform rows unverified |

Other aspect ratios get 5% on each edge.

## Report (for checks, T17)
```ts
import { layoutIssues, layoutReport } from '@omni/layout';
const r = layoutReport(ir, 90);   // { boxes, overlaps, clamped, outside, unsatisfiable, unstable, issues, safeZone }
const all = layoutIssues(ir);     // every frame; each issue once, with the first frame it appears in
```
`boxes` holds every laid-out node's (and target's) box in canvas pixels. Issues carry `code`, `severity`, `nodeId`, `otherId`, `message`, `hint`, `docAnchor`, `path`. `prepare(ir).layoutAt(t)` returns the same solution with its `values`.

## How it runs
- `@omni/core` has a layout hook (`registry.setLayoutPass`, `Plan.layout`, `Prepared.layoutAt`): a pass owns some props of some nodes; each frame it is solved at most once, the first time an owned prop is read, and reads every input before layout through `authored()`.
- Each frame: read a snapshot of the inputs and hash it (BLAKE3). A hit reuses the solution (up to 256 per prepared composition), so a static layout solves once. Otherwise Yoga sizes each container tree (rounding off, so sizes are exact), kiwi solves free nodes in rounds, then the safe zone, then the collision pass. Deterministic: no clock, no randomness, fixed orders.
- Measured on the dev machine, spine/layout (17 laid-out nodes, 6 of them text): a cold solve 4.1 ms per frame at 16:9 and 4.9 ms at 9:16 (p95 6.9 and 5.4 ms), a cache hit 0.4 ms; in order, 94 of 180 frames solve (the bars and labels animate). `pnpm -F @omni/examples timing:layout`.
- `registerSizer(type, sizer)` teaches layout a pack's node type (natural size, anchor, fixed sizes, props to write).
