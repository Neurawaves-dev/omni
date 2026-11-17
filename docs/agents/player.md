# @omni/player

Plays compositions in browsers: play, pause, seek, scrub, loop and playback rate, drawing at `requestAnimationFrame` with composition time taken from a clock. The page's clock by default; an AudioContext's in live mode, so visuals stay on the audio being heard. Errors: [errors.md](errors.md#player-omniplayer). Rendering: [render.md](render.md#browser).

## Quick start
```ts
import { audioContextClock, createPlayer } from '@omni/player';
import { loadCanvasKit } from '@omni/render/browser';
await loadCanvasKit({ wasmUrl: '/canvaskit/canvaskit.wasm' });   // and loadFonts() from @omni/text/browser for text
const { player, renderer, dispose } = await createPlayer(ir, canvas, { loop: true, renderer: { backend: 'webgl' } });
player.play();
player.seek(4.5); player.setRate(0.5); player.setLoop({ start: 2, end: 6 });
slider.oninput = () => player.scrub(Number(slider.value));   // holds playback while dragging
slider.onchange = () => player.endScrub();                   // resumes if it was playing
player.on('draw', ({ t, frame }) => label.textContent = `${t.toFixed(2)} s, frame ${frame}`);
```
`new Player(target, options)` drives anything with `duration`, `fps`, `frameCount`, `drawFrame(frame)` and optionally `drawTime(t)`; `rendererTarget(renderer)` makes one from a `BrowserRenderer`.

## Time
- On each animation frame the player reads its clock once and computes `t = anchor.t + (clock.now() - anchor.clock) * rate`, then wraps t into the loop range or stops at the end. It never counts frames: a stalled tab, dropped frames or a 144 Hz display all land on the frame the clock says (a 200-case property test checks it).
- `snap: 'frame'` (default) shows the output frame covering t, the pixels an export has, and draws only when that frame changes. `snap: 'none'` draws at t itself (smoother than the frame rate on fast displays; needs `drawTime`).
- Drawing happens only inside `requestAnimationFrame`, at most once per animation frame. While paused and unchanged the player schedules nothing.
- `play({ from, at })`: start at composition time `from` when the clock reads `at` (for example the AudioContext time an audio source was scheduled to start); time holds at `from` until then. Without `from`, play continues from the current time, or restarts after the end.
- `seek(t)` and `seekFrame(f)` jump and keep playing if playing. `scrub(t)` holds playback and draws the latest position once per animation frame; `endScrub()` resumes. Changing the rate, loop or clock re-anchors at the current time, so nothing jumps.
- Events: `play`, `pause`, `seek`, `ended` (once, with no loop), `loop` (each wrap), `ratechange`, `draw` (`{ t, frame }`).

## Clocks
- `performanceClock()`: `performance.now()` in seconds (default). `manualClock()`: moves only when told (tests, stepping).
- `audioContextClock(ctx)`: the time of the sample being heard, from `getOutputTimestamp()` extrapolated to now with `performance.now()`, never past `currentTime`, never backwards, standing still while the context is suspended. Before the output device starts, it reads the context time of nothing played yet, so visuals wait for the sound. `{ mode: 'context' }` uses `currentTime` (ahead of the speakers by the output latency).
- Live mode: `player.setClock(audioContextClock(ctx))`, then `player.play({ from: 0, at: startTime })` where `startTime` is when the voice source starts. Suspending the context pauses the visuals with it.
- Reading a clock is playback timing, outside evaluation; frames stay pure functions of t.

## Measured (headless Chromium 156, 1.5 s of spine/type at 30 fps into a 960x540 canvas, WebGL)
| clock | draws | composition time played | wall time | skipped or backward frames |
|---|---|---|---|---|
| page | 45 | 1.5005 s | 1.5005 s | 0 |
| AudioContext, output time | 46 | 1.5120 s (= the clock's advance; 1.4937 s in another run) | 1.5008 s | 0 |
| AudioContext, currentTime | 45 | 1.4933 s | 1.5001 s | 0 |
| manual (never moves) | 1 | 0 | 1.5003 s | 0 |

Composition time always equals the clock's advance. The audio clocks step with the device's 10.7 ms buffers, so over 1.5 s they land within 13 ms of wall time. In headless Chromium the audio output starts about 250 ms after `resume()` (currentTime holds at 0.0107 s and the output timestamp is empty); afterwards the output time trails currentTime by 56 ms, matching `outputLatency` (48 ms) plus one device buffer.

## Audio output
- `createAudioOutput(ctx, { lead, clock, destination })`: buffers scheduled at exact context times under a master gain. `play(audio, at, { group, offset, duration })` returns `{ start, end, stop() }` (never in the past); `fade(group, seconds)` ramps that group's gain to 0 from now and stops its sources at the end (live barge-in: 80 ms); a faded group gets a fresh gain node for new audio. `earliest()` is `currentTime + lead` (30 ms); `clock` is `audioContextClock(ctx)`. A real AudioContext or any object with the same parts (tests pass a fake).
- `audioPlayback(player, output, mix)`: sound and visuals start at the same context time and seeking restarts the sound there, for example with `mixComposition(ir, { assets }).audio` from @omni/audio. Rate 1 only; loops are not applied to the sound.
- `fetchAudioAssets(ir, { baseUrl, fetch, context, decode })` and `fetchAudioAsset`: fetched like images (relative URLs, data: URIs, sha256 checked), WAV decoded by @omni/audio's own decoder (the samples Node mixes), other formats by `context.decodeAudioData` (`OMNI_PLAYER_AUDIO_DECODE` otherwise). `decodeAudioBytes(bytes, id, { context, trimPriming })` decodes bytes you already have. MP3 that the context decodes loses its priming (the encoder and decoder delay, `trimMp3Priming` from @omni/audio: 2257 samples behind the reserved empty first frame of streamed Neurawaves speech, 1105 headerless, none with a Xing, Info or VBRI tag), so sample 0 is the voice's time 0 and word timings land on the audio; `trimPriming: false` keeps it, for a browser whose decoder already trims untagged MP3 (measured only for ffmpeg-based decoders).
