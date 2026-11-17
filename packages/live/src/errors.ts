/**
 * Live-mode errors. Codes are OMNI_LIVE_<NAME>; each has a fix hint and an
 * anchor in docs/agents/errors.md (a test checks both).
 */
import { type ErrorInfo, OmniError, type OmniErrorOptions } from '@omni/core';

export const LIVE_ERRORS = {
  OMNI_LIVE_BAD_OPTIONS: {
    summary:
      'A live option is missing or invalid: no model, speech or audio sink, a look-ahead below 1, a negative wait, an unknown voice for a speaker, or a lesson plan with no steps, a repeated id, a visual without a cue or without a phrase in the lesson language.',
    hint: 'Pass `model: { provider, model }`, `speech` (speechClient() or a provider), `audio` (createAudioOutput(ctx) from @omni/player) and `scene` (liveScene()); see docs/agents/live.md.',
  },
  OMNI_LIVE_NOT_STARTED: {
    summary: 'sendText or interrupt was called before start().',
    hint: 'Await engine.start() first; it fixes the session clock and starts voice detection.',
  },
  OMNI_LIVE_DISPOSED: {
    summary: 'The engine, scene or speech client was used after dispose().',
    hint: 'Create a new engine; a disposed one has released its audio, timers and voice detection.',
  },
  OMNI_LIVE_MODEL: {
    summary: 'The model stream failed during a turn.',
    hint: 'Read `cause` (an OMNI_LLM_* error). The words already spoken stay; send the next message to retry.',
  },
  OMNI_LIVE_SPEECH: {
    summary: 'A speech or transcription request failed, or the speech endpoint answered with an error.',
    hint: 'Check the endpoint (`speechClient({ endpoint })`) and `details.status`. The sentence is skipped and its cues fire at the next sentence boundary.',
  },
  OMNI_LIVE_SPEECH_REQUEST: {
    summary: 'The speech handler received a request it cannot serve: not JSON, no text, or an unknown path or method.',
    hint: 'POST JSON `{ text, voice?, lang?, speed? }` to `<endpoint>/speech`, or audio bytes to `<endpoint>/transcribe`.',
  },
  OMNI_LIVE_CUE: {
    summary: 'A cue has an unknown verb or wrong arguments, so it was dropped.',
    hint: 'Use a verb from the prompt card (show, hide, write, move, set, pulse, color, rect, circle, line, text, image, clear) with its arguments, or register your own with `actions`.',
  },
  OMNI_LIVE_ASSET: {
    summary: 'An asset a cue needs failed to load or was not ready within the hold timeout, so its cue was dropped.',
    hint: 'Check the asset URL and that the page may fetch it; raise `holdTimeout` for slow assets.',
  },
  OMNI_LIVE_SCENE: {
    summary: 'A scene mutation is invalid: an unknown node, a duplicate id, or a prop its type does not have.',
    hint: 'Target an id from the scene summary, give new nodes unique ids, and use props of the node type (docs/agents/core.md).',
  },
  OMNI_LIVE_VAD: {
    summary: 'Voice activity detection could not start: no microphone, no AudioWorklet, or the model failed to load.',
    hint: 'Ask for microphone permission first, serve the model file from the page origin, or fall back to energyVad().',
  },
  OMNI_LIVE_RECORDING: {
    summary: 'A recording cannot be compiled: it is empty, or its IR fails the checker.',
    hint: 'Record at least one turn, and register every node type the scene uses (import @omni/text for text) where you compile it.',
  },
  OMNI_LIVE_HOSTED: {
    summary:
      'The hosted engine could not join the call, the call ended, or the platform or the session channel sent a message Omni cannot read.',
    hint: 'Check the `connection` from session creation (url and token, not expired), that the page may reach the room, and `cause`; see docs/contracts/hosted-engine.md for the messages.',
  },
  OMNI_LIVE_TOOL: {
    summary:
      'A client tool failed, is unknown, or its result did not fit the 64 KB message limit; the agent got an error result instead.',
    hint: 'Read `details.tool` and `cause`. Pass `snapshot` or `gotoStep` to hostedEngine for those tools, and keep tool results compact.',
  },
} as const satisfies Record<string, ErrorInfo>;

export type LiveErrorCode = keyof typeof LIVE_ERRORS;

/** A live error with its catalog hint (or a more specific one). */
export function liveError(code: LiveErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { ...options, hint: options.hint ?? LIVE_ERRORS[code].hint });
}
