# Error catalog

Every Omni error is an `OmniError` with `code`, `message`, `hint`, `docAnchor` (a link to its section here) and, when known, `path` (where in the IR, for example `nodes.card.props.x`). `err.toJSON()` gives the same fields as JSON. When `prepare` or `composition` finds several problems, it throws the first one and lists all of them in `details.issues`.

Codes are `OMNI_<AREA>_<NAME>`. This page lists every code; a test fails if one is missing.

## Core (`@omni/core`)

### OMNI_CORE_INVALID_IR
The composition is malformed: a missing or mistyped header field, a node whose `id` does not match its key, a child that appears twice, a node unreachable from the root, or a parent link that disagrees with `children`. Fix: build with the TS builders, or fix the field at `path`.

### OMNI_CORE_IR_VERSION
`irVersion` is not 1. Fix: use `irVersion: 1`, or upgrade `@omni/core`.

### OMNI_CORE_PARSE
`parse(text)` got text that is not JSON. Fix: pass the exact output of `serialize()`.

### OMNI_CORE_NOT_SERIALIZABLE
`canonicalJson` met a value that is not JSON: a function outside an expression prop, `NaN`, `Infinity`, `undefined` in an array, a class instance or a cycle. Fix: keep IR values to null, booleans, finite numbers, strings, arrays and plain objects.

### OMNI_CORE_BAD_ID
A node id has characters outside letters, digits, `_`, `-`, `.` and `:`. The `/` is reserved for ids derived from paths (`root/rect-0`) and nested compositions (`intro/title`). Fix: rename the node.

### OMNI_CORE_DUPLICATE_ID
Two nodes share an id. Fix: give each node a unique id, or leave `id` out to get one derived from its path.

### OMNI_CORE_UNKNOWN_NODE
A child, root, anchor scope or `ctx.prop(id, ...)` names a node that does not exist. The message suggests the closest id. Fix: correct the id or add the node.

### OMNI_CORE_UNKNOWN_NODE_TYPE
A node's `type` is not registered. Fix: use `group`, `rect`, `ellipse`, `path` or `image`, or import the package that registers the type (for example `@omni/text` for `text`) before evaluating.

### OMNI_CORE_DUPLICATE_NODE_TYPE
`registerNodeType` got a second, different definition for a type name. Fix: choose a unique name, such as one with a pack prefix (`chart.bar`).

### OMNI_CORE_UNKNOWN_PROP
A node sets a prop its type does not define, or an expression reads one. The message suggests the closest name. Fix: correct the name, or put free-form data in `meta`.

### OMNI_CORE_BAD_VALUE
A prop value has the wrong kind or is out of range: a string where a number goes, an unknown enum value, a gradient with fewer than 2 stops, a spring with zero stiffness. Expression results are checked the same way. Fix: give the prop a value of the kind its node type expects (see `docs/agents/core.md`).

### OMNI_CORE_BAD_COLOR
A color string did not parse. Fix: use `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `hsl()`, `oklch()`, a CSS color name, `transparent`, or `[r, g, b, a]` with channels in 0..1.

### OMNI_CORE_BAD_EASING
An easing name is unknown (the message suggests the closest one) or its parameters are invalid, for example cubic-bezier x1 or x2 outside 0..1. Fix: use a name from `EASING_NAMES`, or `{ name: 'cubic-bezier', points: [x1, y1, x2, y2] }`.

### OMNI_CORE_BAD_TIME
A time is not a finite number, an evaluation time is `NaN`, a loop period is not positive, a time op is unknown, or driver samples are not in ascending time order. Fix: pass seconds as finite numbers; time ops are `shift`, `rate`, `ramp`, `loop`, `hold` and `remap`.

### OMNI_CORE_UNKNOWN_ANCHOR
A time reference names an anchor that `composition.anchors` does not declare. The message suggests the closest id. Fix: declare the anchor or fix the spelling.

### OMNI_CORE_UNRESOLVED_ANCHOR
A time reference uses an anchor that is declared but has no `time` yet, for example a word whose speech has not been aligned. Fix: run `resolveAnchors(ir, { word: ..., beat: ... })` with a resolver for the anchor's kind (speech alignment comes from `@omni/speech`, beats from `@omni/audio`), set `time` by hand, or use a number instead.

### OMNI_CORE_ANCHOR_SCOPE
An anchor with a `scope` (its time is measured in that node's local timeline) is used outside that node. Nested compositions scope their anchors to the nest group. Fix: use the anchor only on its scope node's descendants.

### OMNI_CORE_UNKNOWN_ASSET
An image node's `asset` is not in `composition.assets`. Fix: add the asset or correct the id.

### OMNI_CORE_ASSET_SIZE
An image has no size: the node has no `width`/`height` and the asset has none, or the fit is `contain`, `cover` or `none` and the asset's intrinsic size is unknown. Fix: set `width` and `height` on the asset (and on the node if you want a different box).

### OMNI_CORE_EXPR_UNBOUND
A TS expression has no function attached. This happens when the IR was parsed from JSON: functions are never serialized, only their source text. Fix: run the TS module that builds the composition, or use keyframes or the JSON expression language instead.

### OMNI_CORE_EXPR_LANG
An expression's `lang` is not `ts`, and no package provides that language. Fix: use a TS function, or install the package that adds the language (the JSON scene language comes with `@omni/scene`).

### OMNI_CORE_EXPR_THROW
A TS expression threw. The original error is in `cause`. Fix the expression; it receives `ctx` with `t`, `time`, `frame`, `fps`, `props`, `prop()`, `anchors`, `rng` and `theme`.

### OMNI_CORE_EXPR_CYCLE
Expressions read each other in a loop (for example `width` reads `height` and `height` reads `width`). `details.cycle` lists the props involved. Fix: make one of them independent.

### OMNI_CORE_NEST_CONFLICT
A nested composition defines an asset with the same id as the outer composition but different content, or an anchor id is defined twice. Fix: rename one of them.

### OMNI_CORE_IMPURE
Frame code read the wall clock (`Date.now`, `new Date()`, `performance.now`, `process.hrtime`), used unseeded randomness (`Math.random`, `crypto.getRandomValues`, `crypto.randomUUID`) or scheduled a timer, while running under `withPurityGuard`. The guard records calls even when the code catches the error. Fix: use `ctx.t` or `ctx.frame` for time and `ctx.rng` for randomness.
