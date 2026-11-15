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
export type { AssetLoader, AudioSink } from './engine/sink.ts';
export { SILENT, type SpeakOptions, speakUnit, type UnitSpeech } from './engine/speak.ts';
export type { Segment } from './engine/turn.ts';
export type * from './engine/types.ts';
export { LIVE_ERRORS, type LiveErrorCode, liveError } from './errors.ts';
export { type PromptCardOptions, promptCard } from './prompt.ts';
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
export { CueStream, type CueStreamOptions, type CueUnit, parseUnits, type UnitCue } from './stream/cue-stream.ts';
export { type SplitterOptions, UnitSplitter } from './stream/split.ts';
export { type FakeAudioSink, type FakeFade, type FakePlay, fakeAudioSink } from './testing.ts';
export { type FakeTime, fakeTime, realTimers, type TimerHandle, type Timers } from './time.ts';
export type { VadDecision, VadDetector, VadEvents, VadSource } from './vad/types.ts';
