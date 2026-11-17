/**
 * Speech errors. Codes are OMNI_SPEECH_<NAME>; each has a fix hint and an
 * anchor in docs/agents/errors.md (a test checks both). Cue-script errors are
 * positioned: `path` is `script:<line>:<column>` and `details` carries the
 * offset, line, column and an excerpt with a caret under the problem.
 */
import { type ErrorInfo, OmniError, type OmniErrorOptions } from '@omni/core';

export const SPEECH_ERRORS = {
  OMNI_SPEECH_UNCLOSED: {
    summary: 'A cue `{`, a direction `[` or a quoted argument `"` is not closed on its line.',
    hint: 'Close it on the same line: `{show tri}`, `[whispers]`, `{label tri "Right angle"}`. Write `\\{` or `\\[` for a literal brace or bracket.',
  },
  OMNI_SPEECH_UNEXPECTED: {
    summary: 'A `}` or `]` closes nothing, or a cue or direction contains `{`, `[` or `]`.',
    hint: 'Remove the stray character or close the cue first. Write `\\}`, `\\]` or `\\{` for literal characters.',
  },
  OMNI_SPEECH_BAD_ESCAPE: {
    summary: 'A backslash is not followed by one of `{ } [ ] @ \\` (or, inside quotes, `"` or `\\`).',
    hint: 'Write `\\\\` for a backslash. Inside a cue, quote arguments that contain a backslash: `{say "a\\\\b"}`.',
  },
  OMNI_SPEECH_BAD_CUE: {
    summary: 'A cue is empty, or its verb is not a name.',
    hint: 'Write `{verb target args...}`, with a verb of letters, digits, `_`, `.`, `:` or `-` that starts with a letter, for example `{show tri}`.',
  },
  OMNI_SPEECH_BAD_MODIFIER: {
    summary: 'A cue modifier is unknown, repeated or malformed.',
    hint: 'Modifiers are `@end` (fire at the end of the previous word), an offset with a unit (`+0.2s`, `-150ms`) and `~` (span to the next cue), each at most once. Quote an argument that only looks like one: `{move x "-20"}`.',
  },
  OMNI_SPEECH_BAD_PAUSE: {
    summary: 'A pause does not have exactly one duration between 0.001 and 60 seconds, or it has modifiers.',
    hint: 'Write `{pause 0.4}`, `{pause 0.4s}` or `{pause 400ms}`.',
  },
  OMNI_SPEECH_BAD_MARK: {
    summary: 'A marker does not have exactly one valid name, or the name is used twice.',
    hint: 'Write `{mark name}` with a name of letters, digits, `_`, `.`, `:` or `-`, and give each marker its own name.',
  },
  OMNI_SPEECH_BAD_DIRECTION: {
    summary: 'A voice direction is empty or contains a backslash.',
    hint: 'Write a short instruction in brackets, for example `[whispers]`. Write `\\[` for a literal bracket.',
  },
  OMNI_SPEECH_BLOCKED_TEXT: {
    summary: 'Text to be spoken contains a term on the content word-list guard.',
    hint: 'Rewrite the text named in `details.issues`. The guard is a floor of word lists, not a classifier; it blocks explicit sexual terms, slurs and sexual terms next to words for children.',
  },
  OMNI_SPEECH_BAD_OPTIONS: {
    summary: 'An option is invalid: a speed, language, limit, voice for a speaker, or a cue that does not exist.',
    hint: 'Check the option named in the message against docs/agents/speech.md.',
  },
  OMNI_SPEECH_NO_KEY: {
    summary: 'The Neurawaves adapter has no API key.',
    hint: 'Set the Neurawaves API key in the environment of the server or CLI (never in browser code; docs/agents/speech.md names the variable), or pass `apiKey`. For offline work use the fake provider (`--provider fake`).',
  },
  OMNI_SPEECH_BROWSER: {
    summary: 'The Neurawaves adapter was used from browser code.',
    hint: 'Call the Neurawaves API only from a server or the local CLI. In the browser, call your own server, which holds the key.',
  },
  OMNI_SPEECH_BAD_PROVIDER: {
    summary: 'A voice provider spec is unknown, or a provider module could not be loaded or did not return a provider.',
    hint: 'Use `fake`, `neurawaves` or `module:<absolute path>` (in --provider or OMNI_VOICE_PROVIDER). A module default-exports `createProvider(options)`, which returns `{ id, capabilities, stream, synthesize }` and optionally `transcribe` and `voices`; check it with `runProviderContract` from @omni/speech/node.',
  },
  OMNI_SPEECH_REFUSED: {
    summary: 'The voice provider refused the request before any audio was generated.',
    hint: 'Read `details.code`: `invalid_api_key` (check the key), `insufficient_scope` (the key needs the route scope), `key_cap_reached` or `credits_exhausted` (wait for `details.resetsAt`), `rate_limited` (retried after Retry-After), `text_too_long`, `voice_not_found`. Refused requests cost nothing.',
  },
  OMNI_SPEECH_STREAM_FAILED: {
    summary:
      'A speech stream ended with an error event, or a stream or transcription response does not follow the API contract.',
    hint: 'The audio received so far is incomplete and is discarded. A stream that ends with an error event costs nothing; try again later.',
  },
  OMNI_SPEECH_STREAM_CUT: {
    summary: 'A speech stream closed without a done or error event.',
    hint: 'The stream was cut off; its audio is discarded. Retry the request. An accepted request may still be charged.',
  },
  OMNI_SPEECH_DECODE: {
    summary: 'Speech audio could not be decoded.',
    hint: 'MP3 and Opus need ffmpeg: use @omni/speech/node (it decodes with ffmpeg) and check that ffmpeg is installed, or ask the provider for "wav" or "pcm".',
  },
  OMNI_SPEECH_NO_TIMINGS: {
    summary: 'The provider returned no word timings and cannot transcribe the audio to find them.',
    hint: 'Ask for word timings (`wordTiming: true`), or use a provider with `transcribe`.',
  },
  OMNI_SPEECH_ALIGN: {
    summary: 'Too few narration words matched the words the provider timed.',
    hint: 'Check that the voice speaks the script language (`lang`), and that the provider was given the same text. `details.ratio` is the share of words that matched; lower `minMatch` only if the text is right.',
  },
  OMNI_SPEECH_REVOICE_CUES: {
    summary: 'A re-voiced script changed, dropped, added or reordered cue tokens, markers, pauses or speaker turns.',
    hint: 'The translator must keep every `{...}` token and `@speaker:` turn exactly, in the same order, and translate only the narration around them.',
  },
  OMNI_SPEECH_BAD_NARRATION: {
    summary: 'Narration data (the JSON beside a narration WAV) is malformed or from another version.',
    hint: 'Regenerate it with `omni voice <script> -o <file.wav>`, which writes the WAV and its JSON together.',
  },
  OMNI_SPEECH_BAD_CAPTIONS: {
    summary: 'A captions node has malformed caption data or style props.',
    hint: 'Build captions with `captions({ narration, ... })` from @omni/speech, which fills `captions`, `words`, `caption` and `word` for you.',
  },
} as const satisfies Record<string, ErrorInfo>;

export type SpeechErrorCode = keyof typeof SPEECH_ERRORS;

/** A speech error with its catalog hint (or a more specific one). */
export function speechError(code: SpeechErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { ...options, hint: options.hint ?? SPEECH_ERRORS[code].hint });
}
