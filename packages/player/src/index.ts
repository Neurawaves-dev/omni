/**
 * @omni/player: plays compositions in browsers. play, pause, seek, scrub,
 * loop and playback rate, drawing at requestAnimationFrame with composition
 * time taken from a clock: the page's, or an AudioContext's so live mode
 * keeps visuals on the audio being heard.
 */
export {
  type AudioBufferLike,
  type AudioContextLike,
  type AudioNodeLike,
  type AudioOutput,
  type AudioOutputOptions,
  type AudioParamLike,
  type AudioPlayback,
  audioPlayback,
  type BufferSourceLike,
  createAudioOutput,
  type FadeResult,
  type GainNodeLike,
  type PlayHandle,
  type PlayOptions as AudioPlayOptions,
} from './audio.ts';
export {
  type AudioAssetOptions,
  type AudioDecodingContext,
  decodeAudioBytes,
  fetchAudioAsset,
  fetchAudioAssets,
} from './audio-assets.ts';
export {
  type AudioClockOptions,
  type AudioClockSource,
  audioContextClock,
  type Clock,
  type ManualClock,
  manualClock,
  performanceClock,
} from './clock.ts';
export { type CanvasPlayer, createPlayer, rendererTarget } from './create.ts';
export { PLAYER_ERRORS, type PlayerErrorCode, playerError } from './errors.ts';
export {
  type DrawEvent,
  type LoopRange,
  Player,
  type PlayerEvents,
  type PlayerOptions,
  type PlayerTarget,
  type PlayOptions,
} from './player.ts';
