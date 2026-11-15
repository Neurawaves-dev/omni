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
 * it can be drawn, optionally with what loading learned as
 * `{ width, height, duration }` (an image's size), which is added to the
 * asset in the scene. Other resolved values are ignored.
 */
export type AssetLoader = (asset: AssetRef, id: string, signal: AbortSignal) => Promise<unknown>;

/** The size fields of what a loader resolved with. */
export function loadedInfo(value: unknown): Pick<AssetRef, 'width' | 'height' | 'duration'> {
  if (typeof value !== 'object' || value === null) return {};
  const v = value as Record<string, unknown>;
  const out: Pick<AssetRef, 'width' | 'height' | 'duration'> = {};
  for (const key of ['width', 'height', 'duration'] as const) {
    const n = v[key];
    if (typeof n === 'number' && Number.isFinite(n) && n > 0) out[key] = n;
  }
  return out;
}
