# Live mode (@omni/live)

A voice tutor that draws as it speaks and stops when interrupted (SALT, R15). The model writes a cue script; each sentence is spoken as soon as it is parsed, and each cue changes the scene on its word, timed by the audio being heard. Browser-first: `src/` imports no Node module. Errors: [errors.md](errors.md#live-omnilive). Cue syntax: [speech.md](speech.md#cue-scripts). Audio output and the clock: [player.md](player.md).

## Quick start (a page)
```ts
import { openaiCompatible } from '@omni/llm';
import { createLiveView, liveScene, omniEngine, speechClient } from '@omni/live';
import { createAudioOutput } from '@omni/player';
const ctx = new AudioContext(); await ctx.resume();                       // after a click
const audio = createAudioOutput(ctx);                                       // speech goes here
const scene = liveScene({ base: composition({ id: 'board', width: 1280, height: 720, fps: 30, duration: 1, children: [...] }) });
const view = await createLiveView(canvas, scene, { clock: audio.clock, assets: { baseUrl: '/media/' } });
const engine = omniEngine({
  model: { provider: openaiCompatible({ baseUrl: '/llm', prices: 'free' }), model: 'default' },  // your server's route
  speech: speechClient({ endpoint: '/voice' }),                              // your server's route
  audio, scene, loadAsset: view.loadAsset, instructions: 'Teach the area of a triangle.',
});
await engine.start(); view.start(audio.clock.now() - engine.time);
engine.on('cue', (c) => console.log(c.verb, c.error));                      // seconds late
const metrics = await engine.sendText('How do I find the area of a triangle?');
stopButton.onclick = () => engine.interrupt();
```
Keys never reach the page: the model and the voice sit behind routes (`createChatCompletionsHandler` from @omni/llm, `createSpeechHandler` from here). `examples/live/server.ts` is such a server.

## The engine interface (R15.7)
`LiveEngine`: `kind`, `state`, `time` (session seconds on the audio clock; 0 is when `start()` resolved), `start()`, `sendText(text)` (interrupts a turn in progress; resolves with the turn's `TurnMetrics`), `interrupt()` (`InterruptInfo` or null), `dispose()`, `on(event, fn)`.
- Events: `transcript` `{ turn, role, text, final }` (assistant text grows one sentence at a time as each starts playing; after a barge-in only the words heard), `cue` `{ turn, index, verb, args, time, at, error, word, status: fired | dropped | cancelled, reason }`, `state` (`idle`, `listening`, `thinking`, `speaking`, `holding`, `disposed`), `metrics`, `interrupt`, `error` `{ turn, error }`, `tool` `{ turn, id, name, arguments, bytes, truncated, error? }` (hosted engine only).
- `hostedEngine` (below) implements the same interface and fires `cue` when the platform's playback-paced transcript reaches the cue's word, so pages, metrics and recording do not change.

## omniEngine
Options: `model` (`{ provider, model, effort, maxOutputTokens, temperature }`, any @omni/llm provider), `speech` (any @omni/speech provider: `speechClient`, or `fakeProvider()` offline), `audio` (an `AudioSink`: `createAudioOutput(ctx)`), `scene`, `voice`, `voices` (per `@speaker:`), `lang` (default `en`; for `ar` each sentence is sent with its numbers written as words, and the words and cues keep the written tokens), `speed`, `speechModel`, `actions` (extra verbs), `loadAsset`, `decode` (default WAV/PCM; in a page use `audioContextDecoder(audioContext)`: WAV and PCM in TypeScript, MP3 and the rest through the context with the MP3 priming dropped), `lookahead` (2), `readyWait` (0.6 s), `holdTimeout` (10 s), `fade` (0.08 s), `timers`, `vad`, `instructions`, `maxHistory` (12), `maxSentenceChars` (280), `guard`.
1. **Model**: the prompt card (below) is the system prompt; history plus the viewer's words are the messages. The stream feeds a `CueStream`.
2. **Units**: `CueStream.push(delta)` returns finished units, one per sentence: after `. ! ? … ؟` and whitespace, at a line break, after `{pause}`, or at a clause or space past `maxChars`. Each has `words`, `cues` (with `next`/`prev` word), `speaker`, `speech` text, pauses, a parse `error` (spoken without cues) and guard `blocked` issues (not spoken). Any chunking gives the same units (a 200-run property test). `parseUnits(text)` parses at once.
3. **Speech with look-ahead**: units are requested while their index is at most the playing unit's plus `lookahead`, so two sentences are always on the way. Word times come from the voice (or transcription); `alignWords` and `resolveTimed` (@omni/speech/core) place every cue inside its unit.
4. **Scheduler**: units play back to back on the AudioContext (`start = max(previous end + pause, earliest())`). Cues queue at `unit start + cue time`; a timer wakes at the due time, re-checks the audio clock (it moves in device buffers), and applies the cue's mutations stamped with the cue's own time, so the animation starts exactly on the word even when the timer is late. `@omni/player` draws `evaluate(t)` with t from the same clock.
5. **Readiness (R15.2)**: a cue's assets (images) start loading when the cue is parsed. A unit whose assets are still loading waits at its boundary up to `readyWait`, then holds (`state: holding`, `holds++`) until they are ready, so narration never runs ahead of a picture. After `holdTimeout` the cue is dropped (`OMNI_LIVE_ASSET`) and speech goes on.
6. **A failed turn** (the model stream or the network broke before a word) is remembered as "(no answer: the turn failed)", so the next request keeps its turns in step and carries no empty assistant message; the page can send the question again.
7. **Barge-in (R15.3)**: `interrupt()` (or VAD speech-start) ramps the turn's gain to 0 over `fade`, stops its sources at the ramp's end (sources not yet started never play), aborts the model and speech requests, cancels queued cues (`status: cancelled`), keeps the scene, and remembers `{ interruptedAt, heard, sceneSummary }` for the next turn's prompt. `interruptedAt` counts words over the turn's narration.

## Hosted engine (R15.7 to R15.9)
A hosted voice-agent platform runs the call (recognition, turn-taking, barge-in, speech, tools). Two ways to write the replies: Omni's chat-completions route supplies the model and cuts the cues out (custom mode, design 15b), or the platform's own model answers and visuals come from a **lesson plan** (platform mode, T21d, below). The wire is [docs/contracts/hosted-engine.md](../contracts/hosted-engine.md); the studio side is in [studio.md](studio.md#hosted-engine-design-15b).
```ts
import { hostedEngine, liveScene } from '@omni/live/hosted';     // no speech, audio output or CanvasKit
import { livekitRoom } from '@omni/live/livekit';                // livekit-client, Apache-2.0; no vendor SDK
const s = await (await fetch('/api/live/sessions', { method: 'POST', headers, body: JSON.stringify({ engine: 'hosted', language: 'en' }) })).json();
const engine = hostedEngine({ room: livekitRoom(), connection: s.connection, channel: socketChannel(wsUrl(s.websocket)), scene,
  clock: { now: () => performance.now() / 1000 }, snapshot: () => captureJpeg(canvas), gotoStep: (step) => showStep(step) });
await engine.start();                                             // joins, publishes the microphone, plays the agent
```
Options: `room`, `connection` (`{ url, token }` from session creation), `channel` (`{ on(listener), send(message) }`: the session WebSocket; `apps/studio/browser/hosted.ts` has `socketChannel`), `scene`, `clock`, `timers`, `actions`, `tools` (extra client tools), `snapshot`, `gotoStep`, `loadAsset`, `lang`, `charSeconds` (0.068 until measured), `holdTimeout` (10 s), `microphone` (true), `attachAudio`, `protocol` (overrides of `DEFAULT_PROTOCOL`), `maxMessageBytes` (65,536).
- **Cutting cues** (`CueStripper`, `stripCueScript`): model text in, speakable text out; each cue with its UTF-16 `offset` in that text, `edge`, `delay`, `span`. Directions, pauses, markers, speaker tags and malformed tokens go; escapes become characters; a token split across chunks is held, so any chunking gives the same output (200-run property test). Each word is held until it ends and checked with the guard on its sentence so far: a refused word drops the rest of its sentence and its cues (`blocked`).
- **Alignment** (`PacedAlignment`): the heard transcript is aligned to the spoken text over normalized parts, with the spoken suffix free and the earliest end winning, so a repeated word never jumps ahead. A word's start is its chunk's arrival plus the characters before it at the measured rate (seconds per character from chunk arrivals, carried from reply to reply) plus 0.25 s per sentence end and 0.08 s per clause mark before it.
- **Firing** (`cueTarget`): a start cue on the first word whose letters end after its offset, an `@end` cue at the estimated end of the word before; plus `delay`. A cue fires when the transcript reaches its word (late if a chunk came late), or on a timer when its word is later in a chunk. `time` is the estimated word start, so `error` is the lateness against that estimate. `~` spans end at the next cue's heard time, else at an estimate. A cue whose asset is loading waits (up to `holdTimeout`), since the platform's narration cannot be held.
- **Replies and turns**: one chat call is one reply. A transcript segment binds to the first open reply of the turn whose next words match its first word (after 4 words without a match, to the first open one); replies passed over were never spoken and their cues drop. A segment that closes short of its reply's end is an interruption once the viewer speaks, the agent's state leaves `speaking` or an `interrupted` event arrives: the cues past it are `cancelled`, and `interrupt` gives `interruptedAt` (the last word heard, over the turn). A turn ends when the agent is `listening` again; typed text (`sendText`) and the viewer's final transcript start turns.
- **Client tools**: `scene_state`, `snapshot` (the image goes to the channel; the route attaches it to the next model call), `goto_step`, `reset_board` (the `clear` verb), plus `tools`. An unknown or failing tool answers with an error result (`OMNI_LIVE_TOOL`); a result over 64 KB is cut (`nodes` halved, `truncated: true`) or replaced by an error. `HOSTED_TOOLS` and `toolDefinitions()` give the definitions the studio sends at minting.
- **Lesson plan and keyword cues** (`lesson: { plan, settleMs, stepGraceMs, stepMaxWaitMs, onStep }`, `plan.ts`, `plan-runner.ts`): with a platform model no Omni route sees the reply, so nothing is cut out of it and no cue depends on the model writing markup. A `LessonPlan` is steps of visuals: `{ id, cues: [['show', 'tri']], say: { en: ['the base'], ar: ['القاعدة'] }, note? }`. The tracker (`PlanTracker`) reads the agent's paced transcript as it arrives and shows a visual once, when one of its phrases has been spoken.
  - Matching runs over @omni/speech's normalization (case, accents, Arabic diacritics and letter variants, digits as words), and for Arabic without the article and its prefixes. A word counts once a space follows it, or `settleMs` (120) of silence, or its segment closes, so half a word never fires.
  - Visuals fire in plan order: one waits for the ones before it, and a phrase must come after the previous match. The cue event says why (`reason`: `phrase "the base"` or `step end`), `error` is how long after its phrase's last word arrived the visual was shown, and `word` is that word's place in the turn.
  - A step ends when the lesson leaves it. `goto_step` (a number from 1, a step id, or `end`) answers at once with `{ step, of, id, title, ended }`, then moves the board once the reply is over: the open transcript segment has closed and the agent is neither speaking nor thinking (a reply is on its way); after `stepGraceMs` (700) when nothing is open and the agent is idle or its state is not known (a segment may be about to begin); after `stepMaxWaitMs` (8,000) whatever happens. The wait is there because the platform runs the tool when its model writes it, and a real lesson showed the call both before the sentences it belongs to (their first words came 0.1 to 1.4 s later) and in the middle of a reply. The move shows every visual still unfired in the steps before, in order, so the board is complete, and the words heard before it count for those steps. Moving back does nothing. The call ending (`disconnected`) completes the board too. A step that does not exist answers an error result that lists the steps.
  - The viewer speaking over the agent is an interruption (no reply is known to be cut short), and later phrases go on firing. `onStep` gets `{ index, number, of, id, title }` when the lesson is in another step.
  - `planCard(plan, { lang, language })` writes the plan as a section of the model's system prompt (the steps, the exact words to say, when to call `goto_step`); `validatePlan(plan, lang)` throws `OMNI_LIVE_BAD_OPTIONS` for a plan with no steps, a repeated id, a visual with no cue or with no phrase in the language.
- Metrics: `firstAudio` (first transcript chunk), `firstText` (first `say`), `words`, `sentences`, `cues`, `interrupted`, `interruptedAt`, `modelUsd` (from the channel's `budget` events); the speech counters are 0. `recording()` has the scene log and no audio segments.

## Scene, verbs and drivers
- `liveScene({ base, maxDuration = 3600, theme })` holds the IR. `apply(mutation)` takes `add`, `animate` (from the value on screen to `to`), `keyframes` (offsets from `at`), `asset`, `bind`; every mutation has a session time `at` and is checked against the node types (`OMNI_LIVE_SCENE`, the scene unchanged). `log` lists them; `valueAt(id, prop, t)`; `onChange`.
- Built-in verbs (`BUILTIN_ACTIONS`): `show` (with `~`, hides at the next cue), `hide`, `write` (trims a stroke in), `move`, `set`, `color` (fill, or the line of an outline), `pulse` (paths pulse about their middle), `rect`, `circle`, `line`, `text`, `image` (an asset, loaded ahead), `clear`. A verb is `{ usage, assets?(args), run(ctx) }` returning mutations.
- Drivers (R15.4): `apply({ op: 'bind', id, prop, source, default, smoothing })`, then `feed(source, value, t)`. With smoothing τ the shown value approaches each input as `target + (v0 - target)·e^(-Δt/τ)`, sampled at 60 Hz, deterministic in the inputs. The summary lists bound props without values, and the card says not to read them out.
- `summarize(scene, t)`: `{ width, height, time, nodes: [{ id, type, bounds, visible, text?, bound? }] }`; hidden nodes keep the bounds they would have.
- `promptCard({ actions, summary, theme, instructions, lang, interrupted })`: the cue card, verbs with usage, rules (short sentences, a cue right before its word, ids from the scene, bound values not spoken), the scene and theme, and the interruption.

## Generative verbs, names and agent-driven sessions
- `MOTION_ACTIONS` merge over the built-ins (`{ ...BUILTIN_ACTIONS, ...MOTION_ACTIONS }`) and let a model invent visuals while it speaks: `plot` (a function curve with a glow, every free name given as `name=value`, `xRange=a,b`, `yRange=a,b`), `tween` (change a plot value), `flow` (keep a value moving at a rate per second until 3600 s; rate 0 stops it; a later `tween` keeps the flow running), `tex`, `path` (any SVG path, drawn on), `arrow`, `ring`, `ripple` (rings that spread and fade), `chart` (bars, labels split on `|`, or on commas with thousands separators kept), `count` (a number that counts), `camera x y zoom` (moves a `stage` group), `fade`, and styled `rect`, `circle` (tinted cards with an outline and a scale-in) and `text` (words rise in, bold from size 64). Plots and equations need `@omni/math` imported.
- Colors may be theme names (`accent`, `text`, or any key of the live scene's `theme`). A name used again (after `{clear}`, or for a new shape) gets a new node (`name:2`) that the name then refers to, and a visible old one fades out; `resolveId(scene, name)` gives the current node. When the base scene has a `stage` group, new nodes go under it, so `camera` carries them.
- `pushModel()` is a model you push text into: give `provider` to `omniEngine`, `push(script)` adds narration to the turn, `end()` finishes it, an interruption drops what was queued. This is how an agent narrates through tool calls. Recorded segments now carry their `words` (session seconds) for captions.
- `examples/live-agent`: any ACP harness (Kiro, OpenCode, Claude Code through its adapter; `@omni/acp`) drives a session with `speak` and `look` tools, served on 127.0.0.1 and relayed by a stdio MCP server; the viewer's question streams to the voice provider's realtime model (`listen`) as it is spoken; `film.ts` turns a recorded take into a finished episode; `bench.ts` measures how fast each model writes against the voice.

## Metrics (R15.6) and recording (R15.5)
- `TurnMetrics`: `firstAudio` and `firstText` (seconds from the end of input), `cues` (`fired`, `dropped`, `cancelled`, `errorsMs`, `p50Ms`, `p95Ms`, `maxMs`), `underruns`, `holds`, `waited`, `held`, `speechRequests`, `maxLookahead`, `interrupted`, `interruptedAt`, `modelUsd`.
- `engine.recording()` then `compileRecording(rec, { voiceSrc })`: `{ composition, voice, duration }`. Drivers become hold keyframes of what was shown; speech becomes one mono track with each barge-in cut and faded; the audio graph is a clip on `voice`. Write it with `printScene` and `sceneText` (@omni/scene), `encodeWav` (@omni/audio), then `omni render session.json`.

## Speech endpoint
`speechClient({ endpoint, fetch, headers, capabilities })` is a speech provider over fetch; `createSpeechHandler(provider, { guard })` serves it from any provider, checking text with the guard first. Wire (vendor-neutral): `POST <endpoint>/speech` JSON `{ text, voice?, model?, speed?, lang?, wordTiming? }` → event stream `meta`, `audio` `{ seq, mime, data: base64 }`, `words`, `done`, or `error`; `POST <endpoint>/transcribe?lang=` audio bytes → transcript JSON; `GET <endpoint>/voices`. Errors before the stream are JSON `{ error: { code, message, hint } }` with a status; the client raises `OMNI_LIVE_SPEECH` with `details.status` and `details.code`.

## Voice activity detection
`VadDetector` (`process(frame) → 'start' | 'end' | null`) runs inside a `VadSource` (`on('speech-start' | 'speech-end')`, `start`, `stop`). `energyVad()` learns a noise floor (speech 10 dB above it, 120 ms to start, 500 ms hangover). `sileroVad({ ort, model })` speaks the Silero v5 interface on onnxruntime-web: pass `import * as ort from 'onnxruntime-web'` and a model URL you serve; no weights ship with Omni. `micVad({ context, source, detector })` taps a node with an AudioWorklet, resamples to the detector's rate and collects each utterance with 0.3 s of pre-roll for transcription.

## Tests and the demo
- `fakeTime()` (clock and timers that move on `advance`), `fakeAudioSink(time)` (records plays and fades; `soundingAt(t)` gives the gain), `scriptedVad()`; with `fakeLlm` and `fakeProvider` a lesson runs offline and deterministically (`src/engine/omni-engine.test.ts`).
- `fakeRoom()` (agent state, transcript streams, agent events; records what the page publishes) and `fakeChannel()` run the hosted engine offline: `src/hosted/hosted-engine.test.ts` scripts a platform whose transcript is paced to a scripted audio timeline, with a barge-in mid-segment and every client tool. `hosted-plan.test.ts` runs a lesson plan (phrases, delays, step moves, the call ending, Arabic), and `plan.prop.test.ts` has the property tests of the keyword cues (250 runs each, English and Arabic): never before the phrase, each once, in order, complete at step end, and equal to an independent search whatever the chunking.
- `pnpm -F @omni/examples live:serve` serves `examples/live` on 127.0.0.1:8787; `live:run` measures it headless (Brave on SwiftShader, autoplay allowed) and writes the recorded session.

## Measured (headless Brave 156, SwiftShader, AudioContext 48 kHz, output latency 40 ms)
Scripted model (first text after 250 ms, 12 characters per 20 ms), fake speech, a barge-in mid-word, an image 7.5 s late, three turns, 13 fired cues:
| what | result |
|---|---|
| time to first audio, turns 1 to 3 | 306, 397, 359 ms (p50 359 ms; target p50 1.2 s) |
| cue error on the audio clock | p50 0.6 ms, p95 10.8 ms, max 10.8 ms (target p95 50 ms) |
| first frame drawn after the cue | p50 8.2 ms, p95 13.4 ms after the word |
| barge-in | 80 ms ramp; graph silent 85 ms after `interrupt()` (context clock), 85 ms wall; heard silence about 40 ms later (output latency) |
| late image | waited 0.6 s and held 0.55 s at the boundary; its cue fired on its word |
Rendering the recorded 43.5 s session with `omni render --workers 1`: 1305 frames in 10.5 s, -15.7 LUFS.

Hosted engine, fixture only (fake room and clock; transcript chunks 20 to 50 ms after their audio; 24 cues over 8 replies): cue error against the scripted audio, |fire − word start|, p50 34 ms, p95 49 ms, max 49 ms with a chunk per word; p50 36 ms, p95 116 ms, max 118 ms with chunks of one to three words (target p95 150 ms). Real numbers need the owner's key (T21c).

## Limits
- Speech is requested per sentence and played when complete: the first audio waits for a whole first sentence. Streaming the first sentence's audio is a follow-up.
- A cue `@end` at the start of a sentence fires at the sentence's start (the previous word is in another unit). `{mark}` markers are parsed but fire nothing live.
- A live change on a prop the base scene animates with a tween, spring or expression is refused; use constants or keyframes there.
- The Silero adapter is tested against a fake runtime only; its tensor names follow the v5 model and are unverified against real weights here.
- Hosted engine: the `agent-event` and `client-event` message shapes are Omni's defaults, not yet checked against the platform's documentation (T21c); the pause model and the starting rate are estimates; a reply's words are timed only as finely as the platform paces its transcript; there is no voice track to record, so `compileRecording` gives the visuals only.
