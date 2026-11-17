# JSON scenes (@omni/scene)

A JSON scene is a composition written as JSON instead of TypeScript. It mirrors the TS builders one to one and compiles to the same IR, so it renders the same frames. Small models and live mode use it. Errors: [errors.md](errors.md#scene-omniscene). Props of each type: [core.md](core.md), [text.md](text.md), [layout.md](layout.md).

## Check and render
- `omni scene check scene.json` prints every problem (path, code, message, hint), or `ok: 12 nodes, 3 anchors`. Add `--json` for machine output.
- `omni render scene.json -o out.mp4` renders it; every render option works. Asset and narration paths are relative to the scene file.
- In code: `compileScene(json)` gives `{ ok, ir, nodes, anchors }` or `{ ok: false, errors }`; `loadScene(file)` from `@omni/scene/node` also reads narration files. `printScene(ir)` writes IR back as a scene, and `sceneText(scene)` formats it.

## Example 1: a card that springs in
```json
{
  "id": "hello", "width": 1920, "height": 1080, "fps": 30, "duration": 4,
  "children": [
    { "type": "rect", "x": 960, "y": 540, "width": 1920, "height": 1080, "fill": "#0b1026" },
    {
      "type": "rect", "id": "card", "x": 960, "width": 600, "height": 300, "radius": 24, "fill": "#f97316",
      "y": { "kind": "spring", "from": 1300, "to": 540, "start": 0.3, "duration": 0.8, "bounce": 0.2 },
      "opacity": { "kind": "tween", "from": 0, "to": 1, "start": 0.3, "duration": 0.4 }
    }
  ]
}
```
Rules: every node has `"type"`. Props sit next to `type`, as in `rect({ ... })`. `x` and `y` are the center of a rect, ellipse or text; the canvas origin is top-left, y points down. Times are seconds.

## Example 2: text placed by layout, a stagger and an expression
```json
{
  "id": "intro", "width": 1080, "height": 1920, "fps": 30, "duration": 5,
  "anchors": { "drop": { "kind": "marker", "ref": "drop", "time": 1.5 } },
  "children": [
    { "type": "rect", "x": 540, "y": 960, "width": 1080, "height": 1920, "fill": "#111827" },
    { "type": "text", "id": "title", "text": "Two steps", "style": "display", "fill": "#ffffff",
      "layout": { "alignX": { "to": "safe", "edge": "stretch" }, "alignY": { "to": "safe", "edge": "top" } } },
    { "stagger": 0.15, "children": [
      { "type": "ellipse", "x": 340, "y": 960, "width": 120, "height": 120, "fill": "#22c55e",
        "scale": { "kind": "spring", "from": 0, "to": 1, "start": { "anchor": "drop" }, "duration": 0.6, "bounce": 0.4 } },
      { "type": "ellipse", "x": 540, "y": 960, "width": 120, "height": 120, "fill": "#06b6d4",
        "scale": { "kind": "spring", "from": 0, "to": 1, "start": { "anchor": "drop" }, "duration": 0.6, "bounce": 0.4 } }
    ] },
    { "type": "text", "x": 540, "y": 1500, "fill": "#fde68a", "size": 64,
      "text": { "kind": "expr", "src": "fixed(clamp(t / 3, 0, 1) * 100) + '%'" } }
  ]
}
```

## Example 3: fixing what check reports
```text
error OMNI_SCENE_UNKNOWN_PROP at children[1].fil
  Node type "rect" has no prop "fil". Did you mean "fill"?
error OMNI_SCENE_BAD_ANIMATION at children[1].y.kind
  Unknown animation kind "twen". Did you mean "tween"?
2 problems
```
Fix each path as the message says, then run `omni scene check` again until it prints `ok`.

## Scene fields
`id`, `width`, `height` (pixels), `fps` (30, or `{ "num": 30000, "den": 1001 }`), `duration` (seconds) or `durationFrames`, `seed` (rng seed, default 0), `theme` (`{ "id": "clay" }`, a built-in or registered theme id; an unknown id is an error at `theme.id`; or `{ "id": "tides", "tokens": { ... } }`, a theme definition carried in the scene and checked at `theme.tokens.<path>`; see [themes.md](themes.md#inline-themes)), `anchors`, `assets`, `audio`, `narrations`, and `children` (or one `root` node). `$schema` is ignored.
- `anchors`: `{ "id": { "kind": "marker" | "word" | "beat" | "event", "ref": "...", "time": 1.2, "end": 1.5 } }`.
- `assets`: `{ "photo": { "kind": "image", "src": "photo.png", "width": 512, "height": 512 } }`.

## Nodes
`{ "type": "...", "id"?, ...props, "children"?, "window"?, "time"?, "layout"?, "meta"? }`
- Types come from the registry: `group`, `rect`, `ellipse`, `path`, `image` (core), `text`, `row`, `column`, `stack`, `grid` (layout), `captions` (speech), `tex`, `geometry`, `plot.*` (math, [math.md](math.md#json-scenes)), and any type a pack registers. The registry's prop definitions check every prop, so new types need no scene code.
- `id`: letters, digits, `_ - . :`. Leave it out and the node gets `parent/type-n` (`root/rect-0`).
- `window`: `[start, end]`, visible in that local time range. `time`: time ops, as in TS: `{ "op": "shift", "by": 0.5 }` (the same as `delay`), `rate`, `ramp`, `loop`, `hold`, `remap`.
- `layout`: relations such as `{ "below": { "to": "title", "margin": 24 } }` ([layout.md](layout.md)).

## Child items
- `{ "stagger": 0.1, "from": "start" | "end" | "center" | "edges" | index, "start"?, "easing"?, "children": [...] }`: `stagger(children, 0.1, ...)`.
- `{ "sequence": [{ "node": {...}, "duration": 2 }, [{...}, 1.5]], "gap"?, "start"? }`: one after another.
- `{ "nest": { ...a whole scene... }, "id": "intro", "start"?, "rate"?, "x"?, "y"?, "scale"?, "clip"? }`: `nest(composition, ...)`.

## Animation
A prop is a constant or an object with `kind`:

| kind | fields | TS |
|---|---|---|
| tween | `from`, `to`, `duration`, `start` (0), `easing` ("cubic-in-out") | `tween(from, to, { ... })` |
| spring | `from`, `to`, `start`; `duration` and `bounce`, or `stiffness` (170), `damping` (26), `mass` (1); `velocity` | `spring(...)` |
| keyframes | `frames`: `[[time, value], [time, value, "easing"]]` | `keyframes([...])` |
| expr | `src`: an expression | a function prop |
| driver | `source`, `default` | `driver(source, fallback)` |
| const | `value`: an object that has its own `kind` key | `constant(value)` |

`start` and keyframe times take seconds, `{ "anchor": "id", "offset": 0.2, "edge": "end" }`, or a cue: `{ "cue": "show dot" }`. Easings: `linear`, `cubic-out`, `back-in-out`, `{ "name": "cubic-bezier", "points": [0.2, 0, 0, 1] }`, ... ([core.md](core.md#animation)).

## Expressions
`{ "kind": "expr", "src": "320 + sin(time * 2.2) * 10" }`. The language has numbers, text in `'...'` or `"..."`, `true`, `false`, `null`, colors (`#ff8800`, a list `[r, g, b, a]` in 0..1), lists `[a, b]` (arithmetic works on each item), and:
- Operators: `+ - * / % ^` (power), `< <= > >= == !=`, `&& || !`. `-2 ^ 2` is -4. Comparisons do not chain.
- Variables: `t` (the node's local time), `time`, `frame`, `fps`, `duration`, `width`, `height` (the canvas), `PI`, `TAU`.
- Math: `abs sign floor ceil round(x, step?) sqrt exp log sin cos tan asin acos atan atan2(y, x) pow(a, b) mod(a, b) fract min max len get(list, i)`.
- Shaping: `lerp(a, b, u)`, `invlerp(a, b, x)`, `remap(x, a0, a1, b0, b1)`, `clamp(x, lo, hi)`, `smoothstep(e0, e1, x)`, `step(edge, x)`, `ease('cubic-out', u)`.
- Choice: `if(condition, then, else)`; only the chosen branch runs.
- Color and text: `mix(c1, c2, u)` (OKLab, like tweens), `alpha(c, a)`, `fixed(x, digits)` (number to text); `+` joins two texts.
- Random, all seeded from `seed`, the node and the prop: `rng()` (the same value every frame), `rng(frame)` (a new value per frame), `noise(x)`, `noise(x, y)` (smooth, -1..1), `wiggle(frequency, amount, octaves?)` (smooth wobble over `t`).
- Scene: `anchor('id', 'end'?)` (local seconds), `prop('width')` (this node), `prop('card', 'x')` (another node), `theme('color.accent', fallback?)` (a token of the scene's theme by its dotted key, see [themes.md](themes.md#tokens-ctxtheme-a-flat-record-with-dotted-keys); without a theme only the fallback works).

There is no member access, no `eval`, no assignment and no loops; unknown names are errors. Results are checked against the prop's kind, so `fill` needs a color and `text` needs text.

## Audio and narration
- `audio` is `audioGraph()`'s input: `{ "nodes": [{ "kind": "synth", "id": "pad", "recipe": "chime" }, ...], "output": "master" }` ([audio.md](audio.md)). Extra kinds: `{ "kind": "sfx", "id": "pop", "role": "appear", "start": { "cue": "show dot" } }` and `{ "kind": "narration", "id": "voice", "narration": "vo", "asset": "voice" }`.
- `narrations`: `{ "vo": { "src": "vo.json", "start": 0.5 } }` loads what `omni voice` wrote; its `word-<i>` and cue anchors join `anchors`. Captions: `{ "type": "captions", "narration": "vo", "x": 960, "y": 1000, "mode": "highlight" }`.

## Schema and API
- `schema/scene.schema.json` is generated from the TS types (`pnpm -F @omni/scene gen:schema`). `sceneSchema(registry)` adds one definition per registered node type with its props.
- Per-type code: none for props. `registerNodeBuilder` hooks a TS builder that checks more (text styles) or builds more (captions); `@omni/scene/node` installs text, layout and captions.
- Reference scenes: [`examples/json/`](../../examples/json/) holds `shapes.json`, `layout.json` and `layout-vertical.json`, which render byte for byte like their TS versions.
