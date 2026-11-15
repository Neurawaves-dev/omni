/**
 * Player errors. Codes are OMNI_PLAYER_<NAME>; each has a fix hint and an
 * anchor in docs/agents/errors.md (a test checks both).
 */
import { type ErrorInfo, OmniError, type OmniErrorOptions } from '@omni/core';

export const PLAYER_ERRORS = {
  OMNI_PLAYER_BAD_OPTIONS: {
    summary:
      'A player option or call has an invalid value: a time or rate that is not finite, a rate of 0 or below, or a loop range outside the composition.',
    hint: 'Use finite times in seconds, a rate above 0, and a loop range with 0 <= start < end <= duration.',
  },
  OMNI_PLAYER_NO_ANIMATION_FRAME: {
    summary: 'There is no requestAnimationFrame here (Node, or a worker without one), and none was passed.',
    hint: 'Run the player in a page or a worker that has requestAnimationFrame, or pass requestFrame and cancelFrame.',
  },
  OMNI_PLAYER_DISPOSED: {
    summary: 'The player or audio output was used after dispose().',
    hint: 'Create a new player; a disposed one has released its renderer and stopped drawing.',
  },
  OMNI_PLAYER_AUDIO_DECODE: {
    summary: 'An audio asset could not be decoded in the page.',
    hint: 'Serve PCM or float WAV, or pass `context: audioContext` so the browser decodes other formats.',
  },
} as const satisfies Record<string, ErrorInfo>;

export type PlayerErrorCode = keyof typeof PLAYER_ERRORS;

/** A player error with its catalog hint (or a more specific one). */
export function playerError(code: PlayerErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { ...options, hint: options.hint ?? PLAYER_ERRORS[code].hint });
}
