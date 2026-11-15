/**
 * Where the engine sends speech: the parts of @omni/player's AudioOutput it
 * uses, so tests can pass a fake (fakeAudioSink) and pages pass
 * createAudioOutput(new AudioContext()).
 */
import type { AudioData } from '@omni/audio';
import type { AssetRef } from '@omni/core';
import type { Clock, FadeResult, PlayHandle } from '@omni/player';

export type AudioSink = {
  /** The time of the sample being heard, in context seconds. */
  readonly clock: Clock;
  readonly sampleRate: number;
  /** The earliest context time a buffer scheduled now can start. */
  earliest(): number;
  play(audio: AudioData, at: number, options?: { group?: string }): PlayHandle;
  /** Ramp a group to silence over `seconds` and stop its sources then. */
  fade(group: string, seconds: number): FadeResult;
};

/**
 * Loads an asset a cue needs (an image into the view's store). Resolves when
 * it can be drawn, optionally with what loading learned (an image's size),
 * which is added to the asset in the scene.
 */
export type AssetLoader = (
  asset: AssetRef,
  id: string,
  signal: AbortSignal,
) => Promise<void | { width?: number; height?: number; duration?: number }>;
