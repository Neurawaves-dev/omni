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

## Render (`@omni/render`)

### OMNI_RENDER_CANVASKIT
CanvasKit (`canvaskit-wasm`, the "full" build) is missing or failed to initialize. Fix: run `pnpm install`, and use Node 22.18 or newer.

### OMNI_RENDER_NO_DRAWER
A draw op has no drawer: a `custom` op whose `kind` no package registered (`details.kind`, `details.registered`), or an op type FrameState does not define. Fix: import the package that calls `registerCustomDrawer` for that kind before rendering.

### OMNI_RENDER_BAD_FRAME
A FrameState is malformed: an `end` that closes no `begin`, a `begin` without an `end`, or ids that do not match. Fix: draw the FrameState that `evaluate()` returned, unchanged.

### OMNI_RENDER_BAD_PATH
A path's `d` (or a clip path) is not valid SVG path data. Fix: use SVG path syntax such as `M0 0 L100 0 L100 100 Z`.

### OMNI_RENDER_ASSET_LOAD
An image asset could not be read or decoded: the file is missing, is a URL (the renderer reads local files only), or is not PNG, JPEG, WebP or GIF. Fix: check the path; relative paths resolve against `assets.baseDir` (the CLI uses the module's directory).

### OMNI_RENDER_ASSET_MISSING
An image op uses an asset that was not loaded. `createFrameRenderer` loads every `kind: 'image'` asset of the composition; a backend used directly needs `backend.images.add(...)` first. Fix: declare the asset in `composition.assets`.

### OMNI_RENDER_ASSET_SIZE
The decoded image is not the `width` x `height` its asset declares (fit and source rectangles depend on it). Fix: set the asset's size to the file's real pixel size.

### OMNI_RENDER_ASSET_HASH
The asset's bytes do not match its `sha256`. Fix: restore the original file, or update `sha256` if the change is intended.

### OMNI_RENDER_SURFACE
A surface could not be created (size outside 1 to 16384 pixels, or out of memory), or a disposed renderer or backend was used. Fix: render at a supported size, and create a new renderer after `dispose()`.

### OMNI_RENDER_FFMPEG_MISSING
ffmpeg could not be run. Fix: install ffmpeg and put it on `PATH`, or set `OMNI_FFMPEG` (or the `ffmpeg` option) to its path.

### OMNI_RENDER_ENCODER_UNAVAILABLE
No encoder for the codec works: ffmpeg does not list it, and the hardware trial (if any) failed with no software fallback listed either. `details.considered` lists each encoder with its reason. Fix: choose another codec or an ffmpeg build with the encoder.

### OMNI_RENDER_ENCODE_FAILED
ffmpeg exited with an error while encoding, joining chunks or making a GIF palette. `details.stderr` holds ffmpeg's error lines and `details.args` the command. Fix: check the output path, disk space and codec options.

### OMNI_RENDER_BAD_CODEC
The codec id is unknown, its output extension does not fit (`h264` writes `.mp4`, `.mov` or `.m4v`; `vp9` writes `.webm`; `prores` writes `.mov`; `gif` writes `.gif`; `png` writes a directory or `name-%05d.png`), or a lossless render asked for a codec without a lossless mode. Fix: pick a matching codec and file name.

### OMNI_RENDER_AUDIO
Audio was given for a format without audio (GIF, PNG sequences), or without the video duration. Fix: mux audio into MP4, MOV or WebM.

### OMNI_RENDER_BAD_RANGE
`--frames a-b` is malformed or outside `0` to `frameCount - 1`, or a frame index is not an integer. Fix: pass an inclusive range inside the composition, such as `--frames 0-89`.

### OMNI_RENDER_BAD_PRESET
The preset id is unknown (the message suggests the closest), or a fixed-size composition does not have the preset's aspect ratio. Fix: use an id from `listPresets()`, or export a function that builds the composition for `{ preset, width, height, fps }`.

### OMNI_RENDER_NEEDS_MODULE
A composition with TS expressions was sent to worker threads. Functions do not cross threads, so workers must import the module that builds it. Fix: render with `omni render <module.ts>` or `source: moduleSource(path)`, or use one worker.

### OMNI_RENDER_BAD_SOURCE
The module could not be imported, or its export is neither a composition nor a function that returns one. Fix: `export default composition({...})`, or `export default (params) => composition({...})`.

### OMNI_RENDER_WORKER
A render worker crashed or exited early. `details.cause` or `details.stack` has the worker's error. Fix: rerun with `--workers 1` to see the error in the main thread.

### OMNI_RENDER_WORKER_MODULE
A render worker lacks a node type (or the layout pass) that the main thread has for this composition, or could not import a worker module. Worker threads start empty and import only the modules registered with `registerWorkerModule`, then the composition's module when it comes from one. The message names the type, the node that uses it and the package that registered it in the main thread (`details.package`, `details.origin`, read from the call stack at registration; `details.modules` lists what workers imported). Fix: call `registerWorkerModule(import.meta.url)` from `@omni/render` in the module that registers the type (a package's entry), render from a module that imports the package (`moduleSource(path)` or `omni render <module.ts>`), or use one worker.

### OMNI_RENDER_BAD_OPTIONS
A render option is invalid: an output size that changes the aspect ratio, a non-positive frame rate, a bad worker count, a frame buffer of the wrong size, or a worker module that is not an absolute URL. Fix: correct the option named in the message.

### OMNI_RENDER_WEBGL
In a browser, the WebGL2 backend could not start or went away: the page cannot make a WebGL2 context (WebGL disabled, no GPU and no SwiftShader), CanvasKit could not make a GPU context or surface on it, reading pixels back failed, or the context was lost (`webglcontextlost`, from memory pressure or a GPU reset). Fix: use the CPU raster backend (`backend: 'raster'`, which also gives Node's exact bytes); after a context loss, create a new renderer. Headless Chromium needs `--use-angle=gl-egl` (a GPU) or `--use-angle=swiftshader --enable-unsafe-swiftshader` ([render.md](render.md#browser)).

### OMNI_RENDER_EXPORT
`exportVideo` could not make an MP4: the browser has no WebCodecs `VideoEncoder` (or the page is not a secure context), the size is odd, no codec in `codecs` (default avc, vp9, av1) encodes at this size, no audio codec in `audioCodecs` (default aac, opus) works, or the encoder failed or was aborted (`details` and `cause` say which). Fix: use a Chromium-based browser over https or localhost, an even output size, and the codecs it supports; Chromium on Linux has no AAC encoder, so audio falls back to Opus.

## Player (`@omni/player`)

### OMNI_PLAYER_BAD_OPTIONS
A player option or call got an invalid value: a time, frame, `from` or `at` that is not a finite number, a rate of 0 or below, a loop range that is not `0 <= start < end <= duration`, or `snap: 'none'` with a target that has no `drawTime`. Fix: pass times in seconds, a rate above 0 and a loop range inside the composition.

### OMNI_PLAYER_NO_ANIMATION_FRAME
The player found no `requestAnimationFrame` (Node, or a worker without one) and was given no `requestFrame`. Fix: create the player in a page or a worker that has `requestAnimationFrame`, or pass `requestFrame` and `cancelFrame` (tests pass a fake).

### OMNI_PLAYER_DISPOSED
A player or an audio output was used after `dispose()`. Fix: create a new one; a disposed player has stopped drawing and dropped its listeners, and a disposed output has stopped its sources.

### OMNI_PLAYER_AUDIO_DECODE
An audio asset could not be decoded in the page: a WAV file `decodeWav` cannot read, another format with no AudioContext passed as `context`, or a file the browser's `decodeAudioData` refused (`cause` says why). Fix: serve 16, 24 or 32-bit PCM or float WAV, or pass `context: audioContext` to `fetchAudioAssets` so the browser decodes MP3, Opus or AAC.

## Text (`@omni/text`)

### OMNI_TEXT_NOT_READY
Text was evaluated before CanvasKit was loaded in this thread, or a disposed text engine was used. Shaping happens during evaluation, so it needs CanvasKit. `omni render` and `createFrameRenderer` load it first; plain `evaluate()`, `measureText()` and `findMissingGlyphs()` need `await textReady()` once per thread. Fix: call `await textReady()` before evaluating.

### OMNI_TEXT_UNKNOWN_FONT
A style names a family that is neither in the curated set nor registered. The message suggests the closest name. Fix: use a family from `listFonts()` (Inter, Source Serif 4, JetBrains Mono, Noto Naskh Arabic, Noto Kufi Arabic, Caveat, STIX Two Math, the Noto fallbacks), or `registerFont({ data })` first.

### OMNI_TEXT_FONT_LOAD
A font file could not be read or decoded, or a committed file does not match its SHA-256 in `packages/text/fonts/manifest.json`. Fix: restore the fonts from git and run `pnpm -F @omni/text fonts:verify`; `registerFont()` takes TTF, OTF or WOFF2 bytes.

### OMNI_TEXT_FONT_CONFLICT
`registerFont()` got a different font for a family and style that already has one, or a curated family name. Fix: register each family and style once, or give the font its own family name.

### OMNI_TEXT_BAD_STYLE
A text prop has an invalid value: an unknown type token or style field, a span without `text`, a bad OpenType tag, a kinetic spec with an unknown field or easing, or `fit` without both `width` and `height`. `path` names the prop. Fix: check the prop against [text.md](text.md).

### OMNI_TEXT_BAD_PATH
The `path` of text on a path is not valid SVG path data, or it has no length. Fix: give SVG path data with at least one segment, such as `M0 0 C 200 -100, 400 100, 600 0`.

### OMNI_TEXT_MISSING_GLYPH
Reported, not thrown, by `findMissingGlyphs(node)` and `findMissingGlyphsIn(ir)`: characters with glyph id 0 in every font of the node's fallback chain, which would draw as empty boxes. Each issue has `nodeId`, the `missing` characters, `codepoints`, `ranges`, the `fonts` checked and a `hint`. Fix: choose a font that covers the script, add one to `fallback`, or register one. CJK is not in the curated set.

### OMNI_TEXT_FONT_NOT_FETCHED
In a browser, shaping needed a family whose files `loadFonts()` has not fetched (`details.family`, `details.file`). Shaping reads font bytes synchronously, so they must be fetched first; a style's fallback chain counts too. Fix: `await loadFonts({ baseUrl })` before rendering (it fetches every curated family by default), or add the family to `families`.

## Audio (`@omni/audio`)

Graph problems carry a `path` such as `audio.nodes.bed.gain`. `compileGraph` and `mix` throw the first problem and list all of them in `details.issues`; `validateGraph` returns them. Times that name an unknown or unresolved anchor raise the core codes `OMNI_CORE_UNKNOWN_ANCHOR` and `OMNI_CORE_UNRESOLVED_ANCHOR`.

### OMNI_AUDIO_INVALID_GRAPH
`Composition.audio` is not a graph: `version` is not 1, `nodes` is missing, a node's `id` differs from its key, a processor has no `inputs` or a source has some, an input is listed twice, a fade has neither `in` nor `out`, or `master` is malformed. Fix: build the graph with `audioGraph()` and the node builders, or fix the field at `path`.

### OMNI_AUDIO_UNKNOWN_KIND
A node's `kind` is not one of clip, voice, synth, bus, gain, pan, eq, compressor, limiter, reverb, delay, duck or fade. The message suggests the closest kind. Fix: correct the kind.

### OMNI_AUDIO_UNKNOWN_NODE
An entry of `inputs`, a `sidechain` or the graph's `output` names a node that does not exist. The message suggests the closest id. Fix: correct the id or add the node.

### OMNI_AUDIO_CYCLE
Nodes feed each other in a loop; `details.cycle` lists it. Fix: remove one edge. For echoes, use a delay node with `feedback`.

### OMNI_AUDIO_UNUSED_NODE
A node does not reach the output through inputs or sidechains, so it would never be heard. Fix: add it to a bus that reaches the output, or remove it. To render part of a graph on purpose, pass `output: '<node>'` to `mix`.

### OMNI_AUDIO_BAD_PARAM
A parameter or setting is out of range or of the wrong kind: a gain above 24 dB, a pan outside -1..1, a frequency outside 10..24000 Hz, an anchor with a `scope` (audio runs in composition time), or a TS expression or function. Fix: give a number, or `keyframes`, `tween`, `spring` or `driver` from `@omni/core` with number values.

### OMNI_AUDIO_UNKNOWN_PRESET
A synth node's `recipe` names no preset. The message suggests the closest name. Fix: use one of `PRESET_NAMES` (whoosh, swoosh, pop, click, tick, riser, impact, chime, typing, success, error, notification), or an inline recipe.

### OMNI_AUDIO_BAD_RECIPE
A synth recipe is malformed: no positive `duration`, no `layers`, a source without `osc`, `noise` or `fm`, a non-positive frequency, or envelope times outside 0..60 s. The message names the field at `path`. Fix: follow the recipe shape in `docs/agents/audio.md`.

### OMNI_AUDIO_UNKNOWN_ASSET
A clip or voice node plays an asset that `composition.assets` does not define, or that was not passed to `mix` in `assets`. Fix: add `{ kind: 'audio', src: 'file.wav' }` to the composition's assets, and load it with `loadAudioAssets` from `@omni/audio/node` (the CLI does this).

### OMNI_AUDIO_ASSET_LOAD
An audio asset file could not be read, or its `src` is a URL (only local files and `file:` URLs are read). Fix: check the path; relative paths resolve against the assets base directory (the CLI uses the module's directory).

### OMNI_AUDIO_ASSET_HASH
The asset's bytes do not match its `sha256` (`details.expected`, `details.actual`). Fix: restore the original file, or update `sha256` if the change is intended.

### OMNI_AUDIO_BAD_WAV
The file is not a WAV the decoder reads: not RIFF/WAVE, no `fmt ` or `data` chunk, or a sample format other than 8, 16, 24 or 32-bit PCM or 32 or 64-bit float. Fix: convert it, for example `ffmpeg -i in.mp3 -c:a pcm_s24le out.wav`.

### OMNI_AUDIO_SAMPLE_RATE
The engine runs at 48000 Hz and got something else: an AudioContext at another rate, or audio at another rate passed to the loudness meter or beat detection. Clip assets at other rates are resampled when loaded. Fix: create the AudioContext with `{ sampleRate: 48000 }`, or resample with `resample(data, 48000)`.

### OMNI_AUDIO_UNKNOWN_PLATFORM
`master.normalize.platform` names no row of `LOUDNESS_TARGETS`. The message suggests the closest id. Fix: use an id such as `spotify`, `youtube`, `apple-podcasts` or `ebu-r128`, or give `{ target: -14 }` in LUFS.

### OMNI_AUDIO_BAD_PALETTE
A sound palette is malformed, names an unknown role or preset, or a role was asked for that does not exist. Fix: map roles from `SOUND_ROLES` to `{ sound: '<preset>' | recipe, gain?, pitch? }`.

### OMNI_AUDIO_BAD_ANALYSIS
Beat analysis got too little audio (under two 2048-sample frames, or too short for a tempo), or a beat anchor's `ref` is not `"<index>"` or `"onset:<index>"`, or points past the beats found. Fix: analyze a few seconds or more of music, and reference beats the analysis found (`analysis.beats.length`).

## Speech (`@omni/speech`)

Cue-script errors are positioned: `path` is `script:<line>:<column>` (columns count characters), and `details` holds `offset`, `end`, `line`, `column` and an `excerpt` with a caret under the problem. `parseScript` throws the first error and lists all of them in `details.issues`; `tryParseScript` returns them. Syntax: [speech.md](speech.md).

### OMNI_SPEECH_UNCLOSED
A cue `{`, a direction `[` or a quoted argument `"` is not closed on its line. Fix: close it on the same line (`{show tri}`, `[whispers]`, `{label tri "Right angle"}`), or write `\{` or `\[` for a literal brace or bracket.

### OMNI_SPEECH_UNEXPECTED
A `}` or `]` closes nothing, or a cue or direction contains `{`, `[` or `]`. Fix: remove the stray character or close the cue first; write `\}`, `\]` or `\{` for literal characters.

### OMNI_SPEECH_BAD_ESCAPE
A backslash is not followed by one of `{ } [ ] @ \` (inside quotes: `"` or `\`), or a cue has a backslash outside quotes. Fix: write `\\` for a backslash; quote cue arguments that contain one.

### OMNI_SPEECH_BAD_CUE
A cue is empty (`{}`), its verb is quoted or not a name, or a quoted argument touches the next item. Fix: write `{verb target args...}` with a verb such as `show` or `write` (letters, digits, `_`, `.`, `:`, `-`, starting with a letter), and spaces around quoted arguments.

### OMNI_SPEECH_BAD_MODIFIER
A modifier is unknown (`@start`), repeated, out of range, or an offset has no unit (`+0.2`). Fix: use `@end`, one offset with a unit (`+0.2s`, `-150ms`, at most 3600 s) and `~`, each at most once; quote an argument that only looks like one (`{move x "-20"}`).

### OMNI_SPEECH_BAD_PAUSE
A pause has no duration, more than one, a modifier, or a duration outside 0.001 to 60 s. Fix: `{pause 0.4}`, `{pause 0.4s}` or `{pause 400ms}`.

### OMNI_SPEECH_BAD_MARK
A marker has no name, several, a name that is not a name, or a name already used. Fix: `{mark name}` with a unique name of letters, digits, `_`, `.`, `:` or `-`.

### OMNI_SPEECH_BAD_DIRECTION
A direction is empty (`[ ]`) or contains a backslash. Fix: a short instruction such as `[whispers]`; write `\[` for a literal bracket.

### OMNI_SPEECH_BLOCKED_TEXT
Text to be spoken (narration or a direction) contains a term of the word-list guard: an explicit sexual term, a slur, or a sexual word next to a word for a child. Nothing was sent. `details.issues` lists each match with its `category`, `term`, `text` and position. The guard is a floor of word lists, not a classifier. Fix: rewrite the text; adjust lists with `guard: { extra, allow }` only for a reason you can defend.

### OMNI_SPEECH_BAD_OPTIONS
An option is invalid: a speed outside the provider's range, a sample rate, caption limits, a `voices` entry for a speaker with no turn, a cue that `cueAnchor` cannot find (the message suggests the closest), a word over the provider's byte limit, or a voice node whose start is an anchor. Fix: correct the option named in the message.

### OMNI_SPEECH_NO_KEY
The Neurawaves adapter has no API key. Fix: set `NEURAWAVES_API_KEY` in the environment of the server or CLI (never in browser code), or pass `apiKey`. Offline, use `--provider fake` or `fakeProvider()`.

### OMNI_SPEECH_BROWSER
The Neurawaves adapter was created where `window` and `document` exist. A key in a page is a leaked key, and the API refuses requests with a browser `Origin`. Fix: call the API from a server or the CLI; the browser talks to your server.

### OMNI_SPEECH_BAD_PROVIDER
`loadProvider` (or `--provider`, or `OMNI_VOICE_PROVIDER`) got a spec other than `fake`, `neurawaves` or `module:<absolute path>`, or the module could not be imported, has no default-exported function, or that function did not return a provider. `details.problems` lists what is missing from the returned object. Fix: export `default function createProvider(options)` returning `{ id, capabilities: { directions, maxTextBytes, speed: { min, max } }, stream, synthesize }` (plus `transcribe`, `listen` and `voices` if it has them), and run `runProviderContract` against it. See [speech.md](speech.md#custom-providers).

### OMNI_SPEECH_REFUSED
The voice provider refused the request before generating anything, so it cost nothing. `details` has `status`, `code` and the API's `message`, plus `retryAfter`, `capLeft`, `resetsAt` or `creditsLeft` when sent; `code` is `network_error` or `timeout` when no answer came. Fix by `code`: `invalid_api_key` (check the key; not retried), `api_key_from_browser`, `insufficient_scope` (the key needs the `tts` or `stt` scope), `key_cap_reached`, `credits_exhausted` or `quota_exhausted` (wait for `resetsAt`), `rate_limited` (retried after Retry-After up to `maxRetries`), `text_too_long`, `voice_not_found`, `invalid_body`.

### OMNI_SPEECH_STREAM_FAILED
A speech stream ended with an `error` event (`details.kind: "error-event"`, with the API's `code`), or a stream or transcription response broke the contract (`details.kind: "protocol"`: meta missing or twice, bad JSON, bad base64, a word that is not `{ t, s, e }`). The audio so far is discarded. A stream that ends with an error event costs nothing. Fix: retry later; report protocol errors.

### OMNI_SPEECH_STREAM_CUT
A speech stream closed without `done` or `error`, or an audio chunk never arrived. The audio is discarded. Fix: retry the request; the API may still charge an accepted request.

### OMNI_SPEECH_DECODE
Speech audio could not be decoded: ffmpeg is missing or failed on MP3 or Opus, or WAV bytes are malformed. The pure entry decodes only WAV and PCM. Fix: use `@omni/speech/node` (`ffmpegDecoder`, `narrateToFile`, `omni voice`), install ffmpeg or set `OMNI_FFMPEG`, or ask for `format: "wav"`.

### OMNI_SPEECH_NO_TIMINGS
A request came back without word timings and the provider has no `transcribe`. Fix: ask for timings (`wordTiming: true`, the default) or use a provider that transcribes.

### OMNI_SPEECH_ALIGN
Fewer narration words than `minMatch` (default 0.5) matched the words the provider timed (`details.matched`, `details.words`, `details.ratio`), so cue times would be guesses. Fix: check that `lang` matches the script and the voice speaks it; lower `minMatch` only when the text is right.

### OMNI_SPEECH_REVOICE_CUES
A re-voiced script dropped, added, changed or reordered a cue, marker, pause or speaker turn. `details` has `expected` and `got` (the tokens in order), `missing`, `added` and `firstDifference`. Fix: the translator must keep every `{...}` token and `@speaker:` turn exactly, in order, and translate only the narration around them.

### OMNI_SPEECH_BAD_NARRATION
Narration data (the JSON beside a narration WAV) is unreadable, not JSON, from another version, or malformed at `path`. Fix: regenerate it with `omni voice <script> -o <file.wav>`, which writes the WAV and its JSON together.

### OMNI_SPEECH_BAD_CAPTIONS
A `captions` node has caption data that is not `[{ dir, lines: [[[word, text, join], ...], ...] }]`, or a caption names a word the narration lacks. Fix: build the node with `captions({ narration, ... })`, which fills `captions`, `caption` and `word`.

## Layout (`@omni/layout`)

Spec mistakes are thrown when the composition is built or prepared, with `path` naming the key (`nodes.body.layout.below`). The other codes are not thrown: `layoutReport(ir, frame)` and `layoutIssues(ir, frames)` return them as issues (`code`, `severity`, `nodeId`, `otherId` for overlaps, `message`, `hint`, `docAnchor`, `path`) for checks. See [layout.md](layout.md).

### OMNI_LAYOUT_BAD_SPEC
A node's `layout` has an unknown key (the message suggests the closest one), a value of the wrong kind, an unknown strength or edge, an `edge` on a relation other than alignX and alignY, flex keys (`grow`, `shrink`, `basis`, `alignSelf`) on a node outside a container, `layout.width` or `layout.height` on a type that has its own size props, or `safeZone` on a node other than the root. Fix: use the keys in [layout.md](layout.md).

### OMNI_LAYOUT_UNKNOWN_TARGET
A relation names a node that does not exist (the message suggests the closest id), the node itself, or `"parent"` when the parent has no layout box. Fix: name another node, or use `"frame"`, `"safe"` or `"parent"` (give the parent `layout: { width, height }` or make it a container).

### OMNI_LAYOUT_IN_FLOW
A child of a row, column, stack or grid has relations, but its container places it. Fix: put the relation on the container, or take the child out of the flow (move it out of the container, or give it a raw `x` or `y`, which leaves the flow).

### OMNI_LAYOUT_BAD_SAFE_ZONE
The root's `layout.safeZone` names no preset (the message suggests the closest), a preset made for another aspect ratio, or a rectangle that leaves the canvas. Fix: use a preset from `SAFE_ZONES` that matches the canvas (tiktok, reels, shorts, vertical for 9:16; square; portrait; youtube, linkedin, x, landscape for 16:9), or `{ x, y, width, height }` in canvas pixels.

### OMNI_LAYOUT_UNSATISFIABLE
Reported: a required relation (or `aspect`) conflicts with relations added before it, with a size the node sets itself, or with a raw `x` or `y`. It is applied at strength strong instead, so it holds as nearly as the others allow. `details` in the report: `node`, `relation`, `target`, `path`. Fix: remove one of the conflicting relations, give it a weaker strength, or leave out the size so layout can change it.

### OMNI_LAYOUT_UNSAFE
Reported: a node flagged `safe` cannot fit inside the safe zone, because its fixed size is larger or a required relation holds it outside. It is pulled in as far as it can go. Fix: make it smaller, leave out its width so text wraps, or relax the relation.

### OMNI_LAYOUT_CLAMPED
Reported, severity info: a node flagged `safe` was moved or resized (`from`, `to`) to stay inside the safe zone. Fix: nothing if intended; otherwise place it inside the safe zone with relations.

### OMNI_LAYOUT_OVERLAP
Reported: two nodes flagged `avoid` and shown at the frame still overlap after the collision pass (8 passes along each pair's minimum translation vector), usually because required relations, raw positions or a shared container pin them. `area` is the overlap in square pixels. Fix: loosen a required relation or fixed size, or shrink one of them.

### OMNI_LAYOUT_UNSTABLE
Reported: text or container sizes changed in each of 4 rounds of re-measuring, so the last round is used. Fix: look for relations that make a wrapping text's width depend on its own height.

## Vector (`@omni/vector`)

Thrown while a composition is built, evaluated or drawn, with `path` naming the node when one is at fault. See [vector.md](vector.md).

### OMNI_VECTOR_BAD_PATH
SVG path data does not parse: a missing number, a command SVG does not define, a path that does not start with a moveto, an arc flag that is not 0 or 1. `details.position` is the character offset. Fix: correct the path at that position.

### OMNI_VECTOR_BAD_SVG
`importSvg` got text that is not an SVG document: malformed XML (a tag left open, a closing tag that matches nothing, an unterminated comment), or a root element other than `<svg>`. Fix: pass the text of an SVG file.

### OMNI_VECTOR_NO_CANVASKIT
`pathOp` or a `path.bool` node ran before CanvasKit was loaded; booleans are computed by CanvasKit while the composition is evaluated. Fix: `await loadCanvasKit()` from `@omni/render` first (renderers and `omni render` already do).

### OMNI_VECTOR_BAD_LUT
A `.cube` file is malformed: no `LUT_3D_SIZE` (2 to 65), a 1D LUT, an unknown keyword, a line that is not three numbers, or the wrong number of value lines. The message gives the line. Fix: export a 3D LUT with red changing fastest.

### OMNI_VECTOR_BAD_LOTTIE
A Lottie file is not JSON, lacks a numeric `v`-header field (`fr`, `ip`, `op`, `w`, `h`), has a zero size or length, or Skottie refused it. Fix: export it again from Bodymovin; Skottie draws shapes, gradients, masks, mattes and trim paths, and cannot draw text or images.

### OMNI_VECTOR_ASSET_MISSING
A `lottie` node or an effect with a `lut` prop names no asset, or uses an asset whose bytes are not in this process: its `src` is a file path that was never loaded. Fix: build the asset with `lottieAsset()`, `lutAsset()` or `dataAsset()` (a `data:` URI that travels with the composition), or call `await loadVectorAssets(ir, { baseDir })` from `@omni/vector/node`, or `provideAsset(src, bytes)`.

### OMNI_VECTOR_BAD_SHADER
An SkSL runtime effect did not compile, or a surface for it could not be made. The message includes the compiler output. Fix: correct the SkSL: `half4 main(float2 xy)`, children declared as `uniform shader`.

### OMNI_VECTOR_UNKNOWN_EFFECT
An effect scope names an effect that is not registered. Fix: use `grain`, `vignette`, `blur`, `glow`, `lut` or `chroma-key`, or register yours with `registerEffect` before building the composition.

### OMNI_VECTOR_DUPLICATE_EFFECT
`registerEffect` got a second, different definition for a name. Fix: choose a unique name.

### OMNI_VECTOR_BAD_EFFECT
An effect definition is invalid: a name that is not lower case with hyphens, a uniform or asset name that is a common prop (`x`, `scale`, `opacity`, `clip`, `region`, ...), invalid or starting with `u_`, or SkSL without `uniform shader src;`. Fix: rename it.

### OMNI_VECTOR_DRAW_UNBOUND
A `draw` node's paint function is not registered in this process, which happens when the composition came from `parse()` in another process or thread. Functions do not travel in the IR. Fix: build the composition with `draw()` in the module that renders it (the CLI and parallel workers load the module in each thread).

### OMNI_VECTOR_DRAW_FAILED
A `draw` node's paint function threw. The message has the original message and `cause` the error. Fix: paint with only the canvas, `ctx` and `ctx.deps`. If the cause is `OMNI_CORE_IMPURE`, the function read the clock, `Math.random` or a timer.

### OMNI_VECTOR_BAD_OP
A path boolean failed: CanvasKit returned no result (degenerate or self-intersecting input). Fix: give both paths closed, non-degenerate shapes.

### OMNI_VECTOR_BAD_TRANSITION
A `transition` or a `mask` does not have exactly two children. A transition takes the scene that leaves and the scene that arrives; a mask takes the content and the matte. Fix: pass two nodes; wrap several in a `group`.

## Math (`@omni/math`)

Thrown while a composition is evaluated, with `path` naming the node or element at fault and `details` giving the TeX or the expression. See [math.md](math.md).

### OMNI_MATH_TEX
MathJax could not parse a TeX expression: an undefined control sequence, a missing brace, `\frac` with one argument, or a macro from a package Omni does not load. `\newcommand` and `\def` are not loaded on purpose, so one expression can never change how another one renders. The message has MathJax's own text. Fix: correct the TeX; loaded packages are base, ams, html (`\cssId`), color, boldsymbol and braket.

### OMNI_MATH_UNSUPPORTED
The expression needs a character from a font range Omni does not bundle (Hebrew, Cyrillic, Arabic, Devanagari, extended Greek, Braille, bold or italic forms of accented Latin, ...), so MathJax would draw it as text, or MathJax drew an element Omni does not convert. `details.text` or `details.element` names it. Fix: use the bundled ranges (Latin, Greek letters, math symbols, arrows, calligraphic, script, fraktur, double-struck, sans-serif, monospace), or draw that text with a `text` node beside the formula.

### OMNI_MATH_BAD_TERM
A `{{name: tex}}` term is not closed, or its braces do not balance. `details.position` is where it opens. Fix: close it with `}}`, or write `\cssId{name}{tex}`.

### OMNI_MATH_BAD_EXPR
A math expression (a plot's `fn`, `xt`, `yt`, `fx`, `fy`, or a number in a construction) does not parse, calls an unknown function, uses a name that is neither a variable of the node (x, y, t) nor a key of its `values`, or passes the wrong number of arguments; or `values` holds something other than finite numbers. The message has the position and a caret. Fix: correct the expression, or add the name to `values`.

### OMNI_MATH_BAD_CONSTRUCTION
A geometry element has no id or a repeated one, an unknown kind, a field that names an element that is not listed before it, or a reference of the wrong kind (a segment as a circle's center). `path` is `elements[i]`. Configurations with no answer (parallel lines meeting, a tangent from inside a circle) are not errors: those elements and everything built on them are just not drawn. Fix: list elements so each one comes after what it uses, and use the kinds math.md gives for each field.

### OMNI_MATH_BAD_PLOT
A plot's `xRange` or `yRange` is not `[min, max]` with min < max, its width or height is 0, or a number line's `range` is empty. Fix: give increasing ranges and a positive size.

## Themes (`@omni/themes`)

Theme problems carry a `path` such as `theme.colors.ink`. `defineTheme` throws the first problem and lists all of them in `details.issues`; `validateTheme` returns them without throwing.

### OMNI_THEME_INVALID
A theme is malformed: a missing or mistyped field, a number out of range, an option that is not one of the allowed names, or a field the schema does not have (the message suggests the closest one). Fix: correct the field at `path`, or write the theme from `packages/themes/schema/theme.schema.json`.

### OMNI_THEME_BAD_ID
A theme id is not lower case letters, digits and single hyphens, starting with a letter. Fix: use an id such as `clay` or `dark-blue`.

### OMNI_THEME_BAD_COLOR
A color role is not `#rgb`, `#rrggbb`, `oklch(l c h)` or `{ oklch: [l, c, h] }`; lightness is outside 0 to 1 or chroma outside 0 to 0.5; or a given `srgb` fallback is far from the OKLCH value it should match. Fix: leave `srgb` out so it is computed (an out-of-gamut OKLCH color keeps its lightness and hue and loses chroma).

### OMNI_THEME_UNKNOWN_FONT
A type family is not one of the fonts `@omni/text` bundles, or has no Latin letters. Fix: use Inter, Source Serif 4, JetBrains Mono, Caveat or STIX Two Math; `themeFontFamilies()` lists them.

### OMNI_THEME_BAD_MOTION
An easing is unknown (the message suggests a name), a spring has stiffness or mass that is not above 0, or a duration is not above 0 seconds. Fix: use a name from `EASING_NAMES` or a `cubic-bezier`, and durations in seconds.

### OMNI_THEME_BAD_SOUND
The sound palette names a role outside `SOUND_ROLES` or a preset outside `PRESET_NAMES` (both from `@omni/audio`). Fix: use the names the message suggests.

### OMNI_THEME_CONTRAST
`assertContrast` or `defineTheme(input, { aa: true })` found text colors that fail WCAG AA against their background: 4.5 for body text (ink and muted on bg and surface, and captions), 3 for large text (accents and status colors). `details.failures` lists each pair with its ratio. Fix: `repairContrast(theme)` moves only OKLCH lightness until every pair passes, or edit the colors.

### OMNI_THEME_UNKNOWN
A composition's `theme: { id }`, `getTheme` or a scene names a theme that is not registered (the message suggests the closest id), or `token('color.accent')` found no such token because the composition has no theme. Fix: use a built-in (terminal, clay, swiss, blueprint, chalk, noir, newsroom, playful, scientific, paper), `registerTheme(defineTheme({ ... }))` before evaluating, or give `token()` a fallback.

### OMNI_THEME_DUPLICATE
A different theme is already registered under this id. Fix: use another id, or `registerTheme(theme, { replace: true })`.

### OMNI_THEME_GENERATE_FAILED
`generateTheme` or `themeFromReference` could not get a usable theme from the model: the answer still failed the schema or the theme checks (an unknown font, a bad color, a missing field) after the one repair request. `details.issues` lists each problem with its path, `details.attempts` is 2. Nothing is registered. Fix: sharpen or shorten the brief, use a stronger model, or write the theme by hand. Contrast is never the cause: `repairContrast` fixes it locally.

### OMNI_THEME_NO_VISION
`themeFromReference` was given a model that cannot read images (`provider.capabilities(model).vision` is false), so no call was made. Fix: pass a vision model, or pass `capabilities: { vision: true }` to the provider when you know the model reads images.

### OMNI_THEME_BAD_INPUT
The brief is empty, or the reference image is not `{ url }` (http, https or a data URL) or `{ data, mime }` with an `image/*` type. No call was made. Fix: give a brief that says what the theme is for, or a readable image.

## Scene (`@omni/scene`)

`compileScene(scene)` and `omni scene check` return every problem at once. Each has a scene code, a fix hint and `path`, the JSON path of the value at fault (`children[2].fill`, `audio.nodes[0].kind`, `(scene)` for the top level, `(text):3:16` for JSON syntax). Problems another package finds keep their own code in `details.source`. Expression errors give the column and an excerpt with a caret. See [scene.md](scene.md).

### OMNI_SCENE_NOT_JSON
The scene file is missing or its text is not JSON. The message and `path` give the line and column. Fix: check commas, quotes and brackets there; JSON has no comments and no trailing commas.

### OMNI_SCENE_BAD_FIELD
A scene, node, anchor, asset or narration field has the wrong kind of value, for example `width: "1920"` or `children: {}`. Fix: give it the kind [scene.md](scene.md) lists.

### OMNI_SCENE_MISSING_FIELD
A required field is missing: `id`, `width`, `height`, `fps` and `duration` on a scene, `type` on a node, `from`, `to` and `duration` on a tween, `src` on an expression. Fix: add it.

### OMNI_SCENE_UNKNOWN_FIELD
A key is not part of the format at that place, such as `durration` at the top level. The message suggests the nearest valid key. Fix: use it, or move free-form data into `meta`.

### OMNI_SCENE_UNKNOWN_TYPE
No node type has this name in the registry. The message suggests the closest type (`rectangle` gives `rect`); `details.types` lists them all. Fix: use a listed type, or import the package that registers it.

### OMNI_SCENE_UNKNOWN_PROP
A node has a key that is neither a prop of its type nor a node field. The message suggests the nearest name (`fil` gives `fill`); `details.props` lists the type's props. Fix: use the suggested name, or put free-form data in `meta`.

### OMNI_SCENE_BAD_VALUE
A constant (or a tween's `from` or `to`, or a keyframe value) does not fit the prop's kind: a color that does not parse, text where a number goes, a list of the wrong length, a text style token that does not exist. Fix: give a value of the kind the prop expects.

### OMNI_SCENE_BAD_ANIMATION
An animation object is malformed: an unknown `kind` (`twen` gives `tween`), an unknown key, a bad easing, a negative duration, or a spring with both duration and stiffness. Fix: follow the forms in [scene.md](scene.md#animation).

### OMNI_SCENE_BAD_TIME
A time is not seconds, `{ "anchor": "id" }` or `{ "cue": "verb target" }`; a `window` is not `[start, end]`; or a time op is unknown or invalid (`shfit` gives `shift`, a loop period of 0). Fix: correct the value at `path`.

### OMNI_SCENE_BAD_ID
A node id has a character other than letters, digits, `_`, `-`, `.` and `:`. The `/` is reserved for ids the compiler derives. Fix: rename it, or leave `id` out.

### OMNI_SCENE_DUPLICATE_ID
Two nodes share an id; the message names where the first one is. Fix: rename one.

### OMNI_SCENE_UNKNOWN_ANCHOR
A time or an `anchor('...')` call names an anchor that `anchors` (and the narrations) do not declare. The message suggests the closest id. Fix: declare it or correct the spelling.

### OMNI_SCENE_UNRESOLVED_ANCHOR
An anchor is used but has no `time`. Fix: give it a time, or declare it through a narration or beat analysis that sets one.

### OMNI_SCENE_UNKNOWN_NODE
A reference such as `prop('card', 'x')` names a node the scene does not have. Fix: give the node that `id`, or correct the name.

### OMNI_SCENE_UNKNOWN_ASSET
A node or clip names an asset that `assets` does not define, or an asset's size is invalid. Fix: add `{ "kind": "image", "src": "file.png" }` under `assets`.

### OMNI_SCENE_BAD_LAYOUT
A node's `layout` is invalid: an unknown key or relation target, a relation inside a container, an unknown safe zone. `details.source` holds the `OMNI_LAYOUT_*` code. Fix: see [layout.md](layout.md).

### OMNI_SCENE_BAD_AUDIO
The `audio` graph is invalid: an unknown node kind or sound role, a missing id or output, an input that names no node, a parameter out of range. `details.source` holds the `OMNI_AUDIO_*` code. Fix: see [audio.md](audio.md).

### OMNI_SCENE_NARRATION
A narration under `narrations` could not be loaded or checked, a cue time names no cue (the message suggests the closest `{verb target}`), or narrations are used without `@omni/scene/speech`. Fix: write the narration with `omni voice script.txt -o vo.wav` (it saves `vo.json`) and point `src` at the JSON; name cues as written in the script.

### OMNI_SCENE_INVALID
Another package rejected the compiled composition for a reason without a closer scene code; `details.source` has its code. Fix: correct the value at `path`.

### OMNI_SCENE_UNPRINTABLE
`printScene(ir)` met something JSON cannot hold: a TS function expression, an id the compiler would not derive and cannot be written, or a nested composition changed after `nest()`. Every such part is in `details.issues`. Fix: replace TS functions with `{ "kind": "expr", "src": "..." }`.

### OMNI_SCENE_EXPR_SYNTAX
An expression does not parse. The message gives the column and an excerpt with a caret, and says what was expected: a closing `)`, a value after an operator, `if(c, a, b)` instead of `c ? a : b`, `==` instead of `=`. There is no member access (`a.b`) and no units (`0.5s`). Fix: correct the expression at that column.

### OMNI_SCENE_EXPR_UNKNOWN
An expression uses a name that is not a variable (`t`, `time`, `frame`, `fps`, `duration`, `width`, `height`, `PI`, `TAU`) or a whitelisted function. Host names (`Math`, `constructor`, `eval`, ...) are always unknown. The message suggests the closest name. Fix: use one from [scene.md](scene.md#expressions).

### OMNI_SCENE_EXPR_ARITY
A function got too few or too many arguments; the message shows its signature, for example `lerp(a, b, u)`. Fix: pass those arguments.

### OMNI_SCENE_EXPR_TYPE
While evaluating, an operator or function got the wrong kind of value: text in arithmetic, a number where `if` needs true or false, lists of different lengths, a theme token or prop that does not exist. The message names the column. Fix: convert with `fixed(x, digits)`, compare with `>` or `==`, or give `theme('token', fallback)` a fallback.

## Models (`@omni/llm`)

### OMNI_LLM_BAD_REQUEST
A model request is malformed: neither or both of `messages` and `input`, a bad role, a tool message whose `toolCallId` matches no earlier assistant tool call, a tool name outside letters, digits, `_` and `-`, a media part without exactly one of `url` and `data` (or inline data without a `mime` such as `image/png`), or a number out of range. `details.issues` lists every problem. The handler answers HTTP 400 with the same code. Fix: correct the fields named in `details.issues`.

### OMNI_LLM_BAD_SCHEMA
A JSON schema uses a keyword the validator does not implement (for example `patternProperties`, `if` or `dependentRequired`), has an invalid `pattern`, a `$ref` that is not `#` or `#/$defs/<name>`, or an unknown `type`. The validator refuses instead of ignoring the keyword, so a schema that passes means what it says. Fix: use type, enum, const, properties, required, additionalProperties, items, prefixItems, length and range limits, anyOf, oneOf, allOf, not and local `$ref`.

### OMNI_LLM_UNSUPPORTED
The provider or model cannot take what the request asks for, and nothing was sent: an image, audio or video part, tools, a JSON schema, an effort value, or a setting its endpoint has no field for (`stop` and `seed` on the Responses wire, `seed` on Messages). Audio must be inline (`data` and `mime`) on endpoints that take it as base64. `details.capability` names what is missing and `details.supported` lists the model's flags. Fix: remove the part, pick another model, or override the flag with the provider's `capabilities` option when you know the model supports it. The flags for each model are in [llm.md](llm.md#capabilities).

### OMNI_LLM_NO_CREDENTIALS
A provider was created without what it needs: an API key, a Cloudflare account id and token, the Workers AI binding or a base URL. `details.missing` names the options. Fix: pass them from the environment of the server or the local CLI (never from browser code). The package does not read `process.env` itself.

### OMNI_LLM_AUTH
The provider answered HTTP 401 or 403. Fix: check the key or token and its permissions (Cloudflare tokens need Account, Workers AI, Read). The key is masked everywhere in this error.

### OMNI_LLM_RATE_LIMITED
The provider answered HTTP 429. `details.retryAfterSeconds` has the Retry-After header when the provider sent one; the handler passes it on. Fix: wait and retry, or lower the request rate.

### OMNI_LLM_PROVIDER
The provider answered with another error status, sent an error event inside a stream, or the Workers AI binding threw. `details.status` and `details.providerMessage` (masked) say what it said; `details.retryable` is true for 408 and 5xx. Fix: retry a retryable error; otherwise correct the request.

### OMNI_LLM_NETWORK
The request could not reach the provider (DNS, refused connection, TLS). `details.reason` has the masked reason. Fix: check the base URL and the connection, or that a local server is running.

### OMNI_LLM_STREAM
A response was not in the wire format the provider expects (a chunk that is not JSON, a tool call without a name, an empty body) or the stream ended before the provider said it was done. Text received so far is incomplete. Fix: retry; if it repeats, check that the endpoint speaks Chat Completions, Responses or Messages as configured.

### OMNI_LLM_ABORTED
The request was cancelled through its abort signal, or the consumer stopped reading and the upstream request was closed. Fix: nothing; tokens already generated may still be billed.

### OMNI_LLM_BAD_TOOL_CALL
The model produced a tool call whose arguments are not valid JSON. `details.raw` has the text. This usually means the output was cut at `maxOutputTokens` (check `finishReason: "length"`). Fix: raise the limit or retry.

### OMNI_LLM_SCHEMA_INVALID
`completeStructured` got an answer that does not match the schema, sent one repair request that listed the problems, and the second answer did not match either. `details.issues` has the last answer's problems with JSON paths and `details.text` the answer. Fix: loosen the schema, describe its fields, or use a stronger model or a higher effort.

### OMNI_LLM_HOOK
A hook passed to `createChatCompletionsHandler` (`beforeCall` or `filterText`) threw something other than an OmniError. `details.hook` names it. The handler answers HTTP 500. Fix: correct the hook.

## Live (`@omni/live`)

### OMNI_LIVE_BAD_OPTIONS
`omniEngine` was created without `model: { provider, model }`, `speech`, `audio` or `scene`, or with a `lookahead` below 1 or a negative `readyWait`, `holdTimeout` or `fade`; or `hostedEngine` got a `lesson` plan that is invalid (no steps, a repeated step or visual id, a visual with no cue, or one with no trigger phrase in the lesson's language). Fix: pass all four (see [live.md](live.md)); `lookahead` is a whole number of sentences, the waits are seconds; give every visual of a lesson plan a cue and a phrase in the lesson language (`say: { en: [...], ar: [...] }`).

### OMNI_LIVE_NOT_STARTED
`sendText` or `interrupt` ran before `start()`. Fix: `await engine.start()` first; it fixes session time 0 on the audio clock and starts voice detection.

### OMNI_LIVE_DISPOSED
The engine was used after `dispose()`. Fix: create a new engine; a disposed one has faded its speech, cancelled its timers and stopped voice detection.

### OMNI_LIVE_MODEL
The model stream failed during a turn (`cause` is the `OMNI_LLM_*` error). The sentences already parsed still play; the turn ends after them. Fix: read the cause; send the next message to retry.

### OMNI_LIVE_SPEECH
A speech or transcription request failed: the endpoint was unreachable (`details.status` 0), answered with an HTTP error (`details.status`, and `details.code` with the server's own code, for example `OMNI_SPEECH_REFUSED`), sent a broken event stream, or the voice gave no word timings and cannot transcribe. The guard blocking a sentence is reported with this code too (`details.issues`). The sentence is skipped and its cues fire at its boundary. Fix: check the endpoint passed to `speechClient`, and the server's provider.

### OMNI_LIVE_SPEECH_REQUEST
`createSpeechHandler` got a request it cannot serve: a body that is not JSON or has no `text`, an empty or oversized upload to `/transcribe`, the wrong method, or a path that is not `/speech`, `/transcribe` or `/voices`. Fix: POST `{ text, voice?, lang?, speed? }` to `<endpoint>/speech`, or the audio bytes with their Content-Type to `<endpoint>/transcribe?lang=en`.

### OMNI_LIVE_CUE
A cue was dropped or a sentence lost its cues: an unknown verb, missing or non-numeric arguments, a target id the scene does not have, a new id that already exists, or a malformed cue (the sentence is then spoken without cues). The cue event has `status: 'dropped'` and a `reason`. Fix: use the verbs and ids of the prompt card, or add your verbs with `actions`.

### OMNI_LIVE_ASSET
An asset a cue needs failed to load, or was still loading `holdTimeout` seconds (default 10) after its sentence's boundary, so the cue was dropped and the narration went on. Fix: check that the page can fetch the URL, or raise `holdTimeout`.

### OMNI_LIVE_SCENE
A scene change is invalid: it names a node the scene does not have, adds an id that exists, sets a prop the node type does not define or a value of the wrong kind (`details.problems` has the IR checker's messages), animates a prop the base scene animates with a tween, spring or expression, or feeds a stream out of time order. The scene is left as it was. Fix: target ids from the scene summary, use props from [core.md](core.md), and give live changes to constant or keyframed props.

### OMNI_LIVE_VAD
Voice detection could not start or run: no AudioWorklet in this browser, the tap module failed to load, or the Silero model failed to load or to run (`cause`). Fix: ask for the microphone first, serve the model from the page's origin, or use `energyVad()`, which needs no model.

### OMNI_LIVE_RECORDING
`compileRecording` cannot make a valid composition: the recording is empty, or the scene's IR fails the checker (`details.problems`). Fix: record at least one turn; a scene that played live compiles unless its node types were not registered where you compile it (import `@omni/text` for text nodes).

### OMNI_LIVE_HOSTED
The hosted engine could not join the call (`cause`: the room's connect error), the call or the live session ended, the microphone could not be published, a transcript stream broke off, or the platform or the session channel sent a message Omni cannot read. Fix: create a fresh session (the `connection` token expires), check that the page may reach the room's URL (the studio's CSP takes it in `STUDIO_ENGINE_CONNECT_SRC`), and compare the messages with [docs/contracts/hosted-engine.md](../contracts/hosted-engine.md); a platform with other shapes needs `protocol` overrides.

### OMNI_LIVE_TOOL
A client tool failed, is unknown, or its result did not fit the data channel's 64 KB message limit (`details.tool`, `cause`). The agent got an error result (or a result with `truncated: true`) instead. Fix: pass `snapshot` and `gotoStep` (or a `lesson` plan, which answers `goto_step` itself) to `hostedEngine` for those tools, register custom tools in `tools`, and keep results compact. A `goto_step` for a step the lesson plan does not have fails with the list of its steps.

## Agents over ACP (`@omni/acp`)

### OMNI_ACP_BAD_OPTIONS
An ACP option is missing or invalid: no agent command, or a port outside 0 to 65535. Fix: give the agent's command line, for example `kiro-cli acp --model claude-haiku-5.5`, and a free port on 127.0.0.1.

### OMNI_ACP_EXITED
The agent process is not running: it failed to start (the command is not on PATH) or it exited (`details`, the exit code or signal). Pending requests fail with this code. Fix: run the agent command by hand to see its error; a CLI agent usually needs you to log in first (`kiro-cli login`).

### OMNI_ACP_PROTOCOL
The agent answered a request with an error, or `session/new` returned no session id. The message holds the agent's error. Fix: check that the agent speaks ACP protocol version 1 and that you are logged in; for Kiro, `kiro-cli acp --help` lists the flags its engine takes.

### OMNI_ACP_TIMEOUT
The agent did not answer `initialize` or `session/new` within `startTimeout` (default 60 s). Fix: a first start can be slow while the agent loads its MCP servers; give it a local agent config with `includeMcpJson: false` (`writeKiroAgent` does), or raise `startTimeout`.

## Studio (`@omni/studio`)

Every studio error answers `{ error: { code, message, hint, type, status, details? } }` with the HTTP status below. See [studio.md](studio.md).

### OMNI_STUDIO_UNAUTHENTICATED
401. The request has no valid session: no `__Host-omni_session` cookie, an unknown token, an expired session (it is deleted), or a disabled account. Fix: sign in with `POST /api/auth/login` and send the cookie with every request.

### OMNI_STUDIO_BAD_LOGIN
401. The username or the password is wrong; the message is the same for both, and the time taken does not depend on whether the user exists. Fix: check both. Five failures for a username in 15 minutes (or 20 from one address) lock it for the rest of the window (`OMNI_STUDIO_RATE_LIMITED`).

### OMNI_STUDIO_CSRF
403. A state-changing request (POST, PUT, PATCH, DELETE) lacks the session's CSRF token in `x-csrf-token`, carries a wrong one, or the browser marks it as cross-site (an `Origin` that is not the studio's, or `Sec-Fetch-Site` other than `same-origin`). A WebSocket upgrade must carry the studio's `Origin`. Fix: send the `csrf` value from login or `GET /api/auth/me`, from the studio's own pages.

### OMNI_STUDIO_RATE_LIMITED
429 with `Retry-After`. Too many failed logins for a username or an address, or too many uploads to `/api/voice/transcribe` in a minute (`STUDIO_TRANSCRIBE_PER_MINUTE`, default 20). `details.retryAfterSeconds` says how long to wait. Fix: wait, then retry.

### OMNI_STUDIO_BUDGET
402. The call's estimate would take the studio total, the user's total or the live session's total past its cap (for a hosted call on the platform's own model, the estimate is its longest duration at the per-minute price). `details`: `scope` (`studio`, `user` or `session`), `neededUsd`, `spentUsd`, `capUsd`, `remainingUsd`. Nothing was sent to the provider. Fix: a session can be replaced by a new one; the user and studio caps are the owner's (`STUDIO_CAP_USD`, `STUDIO_USER_CAP_USD`, `STUDIO_SESSION_CAP_USD`, or `--cap-usd` per user when seeding).

### OMNI_STUDIO_BAD_REQUEST
400. The body is not JSON, a field is missing or invalid (`details.issues`), a render's content type or length does not match its metadata, or a model request has audio or video parts, which the ledger cannot price. Fix: send the body [studio.md](studio.md) lists for the route.

### OMNI_STUDIO_TOO_LARGE
413. An upload is over its cap: `/api/voice/transcribe` (`STUDIO_TRANSCRIBE_MAX_BYTES`, default 2 MB), a chat body (4 MB) or a render (`STUDIO_RENDER_MAX_MB`, default 95). `details.limitBytes`. Fix: send less.

### OMNI_STUDIO_NOT_FOUND
404. No such route, or the render or live session does not exist for this user (another user's are reported as missing). Fix: check the path and the id.

### OMNI_STUDIO_OFFLINE
Browser only, status 0. The studio UI could not reach the studio at all: the network is down, the Worker is unreachable, or the request was blocked before it left the browser. Nothing was charged. Fix: check the connection, then reload the page or try the action again.

### OMNI_STUDIO_UNKNOWN
Browser only. The studio answered with an error the UI could not read as `{ error: { code } }`, for example a proxy's HTML error page. `status` keeps the HTTP status. Fix: reload; if it repeats, read the Worker's logs for that request.

### OMNI_STUDIO_METHOD
405 with `Allow`. The route exists for another method. Fix: use the method in `Allow`.

### OMNI_STUDIO_SESSION_ENDED
410. The live session named in `x-omni-live-session` has expired (`STUDIO_LIVE_MINUTES`, default 60). Fix: create a new one with `POST /api/live/sessions`.

### OMNI_STUDIO_MODEL_NOT_ALLOWED
400. The requested model is not in `STUDIO_MODELS` (empty by default), or it has no price row in `@omni/llm`'s table, so its calls cannot be estimated. `details.allowed` lists the served models. Fix: use one of them, or omit `model` for the first.

### OMNI_STUDIO_NOT_CONFIGURED
503. A binding, secret or setting the route needs is missing: the Workers AI binding `AI`, `STUDIO_MODELS` (empty by default: `/api/llm`, Omni's own engine and a `custom` hosted session need a model), `NEURAWAVES_API_KEY` for the voice proxy, or `AGENT_ENGINE_URL` and `AGENT_ENGINE_KEY` for a hosted live session (`details.missing`). Fix: follow `apps/studio/RUNBOOK.md`; live lessons on the hosted platform's own model need no `STUDIO_MODELS`.

### OMNI_STUDIO_ENGINE
502. The hosted agent engine did not create the session: it refused (`details.status`, and the platform's error `details.code` when it gave one), timed out or was unreachable (`details.reason`), answered with a redirect (refused, so the key never follows it), or broke the minting contract (`details.field`). The platform's body is never echoed and nothing is stored. Fix: check `AGENT_ENGINE_URL`, `AGENT_ENGINE_KEY` and the adapter behind them against [docs/contracts/hosted-engine.md](../contracts/hosted-engine.md).

### OMNI_STUDIO_CONFIG
500. A studio variable has an invalid value (`details.name`): amounts must be positive decimal dollars, counts positive integers, `STUDIO_SPEECH_FORMAT` one of `wav`, `mp3`, `opus`, `pcm`. Fix: correct it in `wrangler.jsonc` `vars`.

### OMNI_STUDIO_INTERNAL
500. Something unexpected failed inside the Worker; its message is not echoed. Fix: retry; the owner reads the logs with `wrangler tail`.

## Agent surface (`@omni/agent`)

The `omni` CLI and the MCP server. A command with `--json` prints these as `{ "ok": false, "error": { code, message, hint, docAnchor } }` on stdout. `omni docs <CODE>` prints one entry.

### OMNI_AGENT_USAGE
The command line is wrong: an unknown command or flag, a missing argument, or a value out of range. Fix: Run `omni <command> --help` for the usage and every flag.

### OMNI_AGENT_INTERNAL
A command failed with an error that is not an Omni error. Fix: Run the command again without --json to see the stack, and report it with the command line.

### OMNI_AGENT_BAD_SOURCE
The scene file is missing or is not a .ts, .mts, .js, .mjs or .json file. Fix: Pass the path of a scene module that default-exports a composition, or of a JSON scene.

### OMNI_AGENT_BAD_TIME
A time list could not be read, or a time is after the end of the scene. Fix: Give seconds separated by commas, for example `--at 0,1.5,3`, each inside the scene duration.

### OMNI_AGENT_UNKNOWN_NODE
The scene has no node with that id. Fix: Run `omni inspect <scene> --at <t>` to list the node ids.

### OMNI_AGENT_UNKNOWN_TOPIC
There is no docs topic or error entry with that name. Fix: Run `omni docs` to list the topics, then `omni docs <topic>`.

### OMNI_AGENT_UNKNOWN_THEME
The theme id is not registered, or the theme file is missing or not JSON. Fix: Run `omni theme list` for the ids, or pass the path of a theme JSON file.

### OMNI_AGENT_EXISTS
The target files already exist, and Omni will not overwrite them. Fix: Pick another folder or name, or pass --force to overwrite the files Omni writes.

### OMNI_AGENT_UNKNOWN_KIND
`omni new` does not know that kind. Fix: Use node, effect, transition, check, theme, sound or pack.

### OMNI_AGENT_BAD_NAME
A name for `omni new` is not valid: it has characters outside lower case letters, digits and hyphens, is a JavaScript keyword, or is already a node type. Fix: Use lower case letters, digits and hyphens, starting with a letter, for example `my-card`.

### OMNI_AGENT_CONFIRM
An MCP tool that spends money or calls a paid model was called without `confirm: true`. Fix: Ask the person first, then call the tool again with `confirm: true`.

### OMNI_AGENT_EXEC_TIMEOUT
A scene ran longer than its time limit in the sandbox worker of omni_exec. Fix: Remove loops that do not end, or raise `timeoutMs` (default 20000, at most 60000).

### OMNI_AGENT_EXEC_LIMIT
A scene used more memory than the sandbox worker of omni_exec allows. Fix: Build smaller compositions (fewer nodes, smaller arrays), or raise `memoryMb` (default 512, at most 2048).

### OMNI_AGENT_PROJECT_PATH
A path given to an MCP tool is outside the project folder. Fix: Use paths inside the project folder (relative paths resolve against it); the server never touches files elsewhere.

### OMNI_AGENT_BAD_BRIEF
The brief file is missing or is not a JSON object. Fix: Run `omni brief init` to write a template, then `omni brief check brief.json`.

### OMNI_AGENT_BAD_STORYBOARD
The storyboard file is missing or invalid, or a model's storyboard still did not match after one repair request. Fix: Run `omni storyboard <brief>` again, or fix the paths the message lists; the schema is packages/agent/schema/storyboard.schema.json.

### OMNI_AGENT_NO_MODEL
No model provider could be built: none was chosen, a credential is missing from the environment, or a required flag is missing. Fix: Pass --provider (cloudflare, openrouter, meta, anthropic, openai-compatible or fake) and set its environment variables; the message names them.

### OMNI_AGENT_COST
The estimate of a paid or heavy step is over the limits (USD 0.50 or 10 minutes of render time by default), or a paid part has no known price. Fix: Ask the person, then pass --yes (MCP: confirm: true), or raise --max-usd or --max-render-minutes (environment: OMNI_MAX_USD, OMNI_MAX_RENDER_MINUTES). Nothing was sent or rendered.
