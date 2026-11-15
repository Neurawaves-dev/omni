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
- Events: `transcript` `{ turn, role, text, final }` (assistant text grows one sentence at a time as each starts playing; after a barge-in only the words heard), `cue` `{ turn, index, verb, args, time, at, error, word, status: fired | dropped | cancelled, reason }`, `state` (`idle`, `listening`, `thinking`, `speaking`, `holding`, `disposed`), `metrics`, `interrupt`, `error` `{ turn, error }`.
- A hosted engine (T21b) implements the same interface and fires `cue` when the platform's playback-paced transcript reaches the cue's word, so pages, metrics and recording do not change.

## omniEngine
Options: `model` (`{ provider, model, effort, maxOutputTokens, temperature }`, any @omni/llm provider), `speech` (any @omni/speech provider: `speechClient`, or `fakeProvider()` offline), `audio` (an `AudioSink`: `createAudioOutput(ctx)`), `scene`, `voice`, `voices` (per `@speaker:`), `lang` (default `en`), `speed`, `speechModel`, `actions` (extra verbs), `loadAsset`, `decode` (default WAV/PCM), `lookahead` (2), `readyWait` (0.6 s), `holdTimeout` (10 s), `fade` (0.08 s), `timers`, `vad`, `instructions`, `maxHistory` (12), `maxSentenceChars` (280), `guard`.
1. **Model**: the prompt card (below) is the system prompt; history plus the viewer's words are the messages. The stream feeds a `CueStream`.
2. **Units**: `CueStream.push(delta)` returns finished units, one per sentence: after `. ! ? … ؟` and whitespace, at a line break, after `{pause}`, or at a clause or space past `maxChars`. Each has `words`, `cues` (with `next`/`prev` word), `speaker`, `speech` text, pauses, a parse `error` (spoken without cues) and guard `blocked` issues (not spoken). Any chunking gives the same units (a 200-run property test). `parseUnits(text)` parses at once.
3. **Speech with look-ahead**: units are requested while their index is at most the playing unit's plus `lookahead`, so two sentences are always on the way. Word times come from the voice (or transcription); `alignWords` and `resolveTimed` (@omni/speech/core) place every cue inside its unit.
4. **Scheduler**: units play back to back on the AudioContext (`start = max(previous end + pause, earliest())`). Cues queue at `unit start + cue time`; a timer wakes at the due time, re-checks the audio clock (it moves in device buffers), and applies the cue's mutations stamped with the cue's own time, so the animation starts exactly on the word even when the timer is late. `@omni/player` draws `evaluate(t)` with t from the same clock.
5. **Readiness (R15.2)**: a cue's assets (images) start loading when the cue is parsed. A unit whose assets are still loading waits at its boundary up to `readyWait`, then holds (`state: holding`, `holds++`) until they are ready, so narration never runs ahead of a picture. After `holdTimeout` the cue is dropped (`OMNI_LIVE_ASSET`) and speech goes on.
6. **Barge-in (R15.3)**: `interrupt()` (or VAD speech-start) ramps the turn's gain to 0 over `fade`, stops its sources at the ramp's end (sources not yet started never play), aborts the model and speech requests, cancels queued cues (`status: cancelled`), keeps the scene, and remembers `{ interruptedAt, heard, sceneSummary }` for the next turn's prompt. `interruptedAt` counts words over the turn's narration.

## Scene, verbs and drivers
- `liveScene({ base, maxDuration = 3600, theme })` holds the IR. `apply(mutation)` takes `add`, `animate` (from the value on screen to `to`), `keyframes` (offsets from `at`), `asset`, `bind`; every mutation has a session time `at` and is checked against the node types (`OMNI_LIVE_SCENE`, the scene unchanged). `log` lists them; `valueAt(id, prop, t)`; `onChange`.
- Built-in verbs (`BUILTIN_ACTIONS`): `show` (with `~`, hides at the next cue), `hide`, `write` (trims a stroke in), `move`, `set`, `color` (fill, or the line of an outline), `pulse` (paths pulse about their middle), `rect`, `circle`, `line`, `text`, `image` (an asset, loaded ahead), `clear`. A verb is `{ usage, assets?(args), run(ctx) }` returning mutations.
- Drivers (R15.4): `apply({ op: 'bind', id, prop, source, default, smoothing })`, then `feed(source, value, t)`. With smoothing τ the shown value approaches each input as `target + (v0 - target)·e^(-Δt/τ)`, sampled at 60 Hz, deterministic in the inputs. The summary lists bound props without values, and the card says not to read them out.
- `summarize(scene, t)`: `{ width, height, time, nodes: [{ id, type, bounds, visible, text?, bound? }] }`; hidden nodes keep the bounds they would have.
- `promptCard({ actions, summary, theme, instructions, lang, interrupted })`: the cue card, verbs with usage, rules (short sentences, a cue right before its word, ids from the scene, bound values not spoken), the scene and theme, and the interruption.

## Metrics (R15.6) and recording (R15.5)
- `TurnMetrics`: `firstAudio` and `firstText` (seconds from the end of input), `cues` (`fired`, `dropped`, `cancelled`, `errorsMs`, `p50Ms`, `p95Ms`, `maxMs`), `underruns`, `holds`, `waited`, `held`, `speechRequests`, `maxLookahead`, `interrupted`, `interruptedAt`, `modelUsd`.
- `engine.recording()` then `compileRecording(rec, { voiceSrc })`: `{ composition, voice, duration }`. Drivers become hold keyframes of what was shown; speech becomes one mono track with each barge-in cut and faded; the audio graph is a clip on `voice`. Write it with `printScene` and `sceneText` (@omni/scene), `encodeWav` (@omni/audio), then `omni render session.json`.

## Speech endpoint
`speechClient({ endpoint, fetch, headers, capabilities })` is a speech provider over fetch; `createSpeechHandler(provider, { guard })` serves it from any provider, checking text with the guard first. Wire (vendor-neutral): `POST <endpoint>/speech` JSON `{ text, voice?, model?, speed?, lang?, wordTiming? }` → event stream `meta`, `audio` `{ seq, mime, data: base64 }`, `words`, `done`, or `error`; `POST <endpoint>/transcribe?lang=` audio bytes → transcript JSON; `GET <endpoint>/voices`. Errors before the stream are JSON `{ error: { code, message, hint } }` with a status; the client raises `OMNI_LIVE_SPEECH` with `details.status` and `details.code`.

## Voice activity detection
`VadDetector` (`process(frame) → 'start' | 'end' | null`) runs inside a `VadSource` (`on('speech-start' | 'speech-end')`, `start`, `stop`). `energyVad()` learns a noise floor (speech 10 dB above it, 120 ms to start, 500 ms hangover). `sileroVad({ ort, model })` speaks the Silero v5 interface on onnxruntime-web: pass `import * as ort from 'onnxruntime-web'` and a model URL you serve; no weights ship with Omni. `micVad({ context, source, detector })` taps a node with an AudioWorklet, resamples to the detector's rate and collects each utterance with 0.3 s of pre-roll for transcription.

## Tests and the demo
- `fakeTime()` (clock and timers that move on `advance`), `fakeAudioSink(time)` (records plays and fades; `soundingAt(t)` gives the gain), `scriptedVad()`; with `fakeLlm` and `fakeProvider` a lesson runs offline and deterministically (`src/engine/omni-engine.test.ts`).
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

## Limits
- Speech is requested per sentence and played when complete: the first audio waits for a whole first sentence. Streaming the first sentence's audio is a follow-up.
- A cue `@end` at the start of a sentence fires at the sentence's start (the previous word is in another unit). `{mark}` markers are parsed but fire nothing live.
- A live change on a prop the base scene animates with a tween, spring or expression is refused; use constants or keyframes there.
- The Silero adapter is tested against a fake runtime only; its tensor names follow the v5 model and are unverified against real weights here.
