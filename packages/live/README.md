# @omni/live

Live mode (SALT): a voice tutor that draws as it speaks and stops when interrupted. Browser-first; `src/` imports no Node module.

```ts
import { createLiveView, liveScene, omniEngine, speechClient } from '@omni/live';
import { createAudioOutput } from '@omni/player';

const audio = createAudioOutput(new AudioContext());
const scene = liveScene({ base: composition({ ... }) });
const view = await createLiveView(canvas, scene, { clock: audio.clock });
const engine = omniEngine({ model: { provider, model }, speech: speechClient({ endpoint: '/voice' }), audio, scene, loadAsset: view.loadAsset });
await engine.start(); view.start(audio.clock.now() - engine.time);
const metrics = await engine.sendText('How do I find the area of a triangle?');   // first audio, cue errors, holds
engine.interrupt();                                                               // 80 ms fade, queued cues cancelled
const { composition, voice } = compileRecording(engine.recording());              // render it with omni render
```

- `LiveEngine`: the interface every engine implements.
- `omniEngine`: the model through `@omni/llm`, `CueStream` (one unit per sentence), speech with two sentences of look-ahead, an audio-clock scheduler, readiness holds, barge-in, metrics.
- `hostedEngine` (also from `@omni/live/hosted`, which leaves out speech, audio and CanvasKit): a hosted voice-agent platform runs the call through `livekitRoom()` (`@omni/live/livekit`, livekit-client); cues fire on its playback-paced transcript (`PacedAlignment`), cues past an interruption are cancelled, client tools answer under 64 KB. `CueStripper` cuts cues out of model text with their offsets, for the server's chat route. With a platform whose own model writes the replies, pass `lesson: { plan }`: a `LessonPlan` (steps of visuals with trigger phrases in each language) fires each visual once, in order, when the paced transcript reaches its phrase, `goto_step` moves between steps, and `planCard` writes the plan for the model's prompt. Contract: [docs/contracts/hosted-engine.md](../../docs/contracts/hosted-engine.md).
- `liveScene`, `BUILTIN_ACTIONS` (cue verbs), drivers with smoothing, `summarize`, `promptCard`, `compileRecording`.
- `speechClient` and `createSpeechHandler`: a vendor-neutral speech endpoint over fetch.
- `energyVad`, `sileroVad` (onnxruntime-web, model supplied by you), `micVad`.
- Tests: `fakeTime`, `fakeAudioSink`, `scriptedVad`, `fakeRoom`, `fakeChannel`.

Docs: [docs/agents/live.md](../../docs/agents/live.md), [errors](../../docs/agents/errors.md#live-omnilive). Demo: [examples/live](../../examples/live/).
