/**
 * @omni/live/hosted: what a page needs for hosted lessons (design 15b), the
 * hosted engine and the live scene with its cue verbs, without the Omni
 * engine's speech, audio output and canvas view. A page that only runs
 * hosted lessons stays small and pulls in no CanvasKit. Join the call with
 * `livekitRoom()` from `@omni/live/livekit`.
 */
export type * from './engine/types.ts';
export {
  type HostedChannel,
  type HostedChannelEvent,
  type HostedConnection,
  type HostedEngineOptions,
  type HostedLiveEngine,
  hostedEngine,
  type Snapshot,
} from './hosted/hosted-engine.ts';
export {
  type FireReason,
  forLanguage,
  type LessonPlan,
  type PlanCardOptions,
  type PlanCue,
  type PlanFire,
  type PlanStep,
  PlanTracker,
  type PlanVisual,
  phraseTokens,
  planCard,
  primaryLanguage,
  validatePlan,
} from './hosted/plan.ts';
export type { GotoResult, LessonOptions, StepInfo } from './hosted/plan-runner.ts';
export { DEFAULT_PROTOCOL, type HostedProtocol, hostedProtocol, MAX_CLIENT_MESSAGE_BYTES } from './hosted/protocol.ts';
export type { HostedRoom } from './hosted/room.ts';
export { type ClientTool, HOSTED_TOOLS, toolDefinitions } from './hosted/tools.ts';
export { BUILTIN_ACTIONS, type CueAction, type CueActions } from './scene/actions.ts';
export { LiveScene, type LiveSceneOptions, liveScene, type Mutation } from './scene/live-scene.ts';
export { type SceneSummary, summarize } from './scene/summary.ts';
