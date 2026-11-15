/**
 * @omni/live: live mode (SALT), a voice tutor that draws as it speaks and
 * stops when interrupted. The LiveEngine interface that every engine
 * implements; omniEngine, Omni's own cascade (model through @omni/llm, a
 * streaming cue-script parser, speech per sentence with look-ahead, an
 * audio-clock scheduler, readiness, barge-in, drivers, per-turn metrics);
 * the live scene and its cue verbs; the prompt card; a fetch-based speech
 * client and the handler that serves it; voice activity detection; recording
 * to a Composition; and the canvas view on @omni/player.
 *
 * Browser-first: nothing here imports a Node module (Biome checks src/).
 */
export { Emitter } from './engine/emitter.ts';
export { cueStats, percentile } from './engine/metrics.ts';
export { type OmniEngineOptions, type OmniLiveEngine, omniEngine, type Recording } from './engine/omni-engine.ts';
export { type AssetLoader, type AudioSink, loadedInfo } from './engine/sink.ts';
export { SILENT, type SpeakOptions, speakUnit, type UnitSpeech } from './engine/speak.ts';
export type { Segment } from './engine/turn.ts';
export type * from './engine/types.ts';
export { LIVE_ERRORS, type LiveErrorCode, liveError } from './errors.ts';
export { type PromptCardOptions, promptCard } from './prompt.ts';
export {
  type CompiledRecording,
  type CompileRecordingOptions,
  compileRecording,
  voiceTrack,
} from './record/compile.ts';
export { argValue, BUILTIN_ACTIONS, type CueAction, type CueActions, type CueContext } from './scene/actions.ts';
export {
  framesValue,
  LiveScene,
  type LiveSceneOptions,
  type LogEntry,
  liveScene,
  type Mutation,
  type NodeInput,
} from './scene/live-scene.ts';
export { type SceneSummary, type SummaryNode, type SummaryOptions, summarize } from './scene/summary.ts';
export { type FetchFn, type SpeechClientOptions, speechClient } from './speech/client.ts';
export { createSpeechHandler, type SpeechHandler, type SpeechHandlerOptions } from './speech/handler.ts';
export { SPEECH_PATHS, toBase64 } from './speech/wire.ts';
export { CueStream, type CueStreamOptions, type CueUnit, parseUnits, type UnitCue } from './stream/cue-stream.ts';
export { type SplitterOptions, UnitSplitter } from './stream/split.ts';
export {
  type FakeAudioSink,
  type FakeFade,
  type FakePlay,
  fakeAudioSink,
  type ScriptedVad,
  scriptedVad,
} from './testing.ts';
export { type FakeTime, fakeTime, realTimers, type TimerHandle, type Timers } from './time.ts';
export { type EnergyVadOptions, energyVad } from './vad/energy.ts';
export { LinearResampler, type MicVadOptions, micVad } from './vad/mic.ts';
export {
  type OrtLike,
  type OrtSessionLike,
  type OrtTensorLike,
  type SileroVadOptions,
  sileroVad,
} from './vad/silero.ts';
export type { VadDecision, VadDetector, VadEvents, VadSource } from './vad/types.ts';
export { createLiveView, type LiveView, type LiveViewOptions } from './view.ts';
