/**
 * Audio errors. Codes are OMNI_AUDIO_<NAME>; each has a fix hint and an
 * anchor in docs/agents/errors.md (a test checks both).
 */
import { type ErrorInfo, OmniError, type OmniErrorOptions } from '@omni/core';

export const AUDIO_ERRORS = {
  OMNI_AUDIO_INVALID_GRAPH: {
    summary: 'The audio graph is malformed: a missing or mistyped field, or a node whose id does not match its key.',
    hint: 'Build the graph with audioGraph() and the node builders, or fix the field named in the message.',
  },
  OMNI_AUDIO_UNKNOWN_KIND: {
    summary: 'An audio node has a kind this engine does not know.',
    hint: 'Use clip, voice, synth, bus, gain, pan, eq, compressor, limiter, reverb, delay, duck or fade.',
  },
  OMNI_AUDIO_UNKNOWN_NODE: {
    summary: 'An input, sidechain or output names an audio node that the graph does not define.',
    hint: 'Check the spelling, or add the node to the graph.',
  },
  OMNI_AUDIO_CYCLE: {
    summary: 'Audio nodes feed each other in a loop.',
    hint: 'Remove one edge of the loop. Use a delay node with feedback for echoes instead of a loop in the graph.',
  },
  OMNI_AUDIO_UNUSED_NODE: {
    summary: 'An audio node does not reach the output, so it would never be heard.',
    hint: 'Add it to the inputs of a bus that reaches the output, or remove it.',
  },
  OMNI_AUDIO_BAD_PARAM: {
    summary: 'An audio parameter has the wrong type or is out of range.',
    hint: 'Give a number, or keyframes, a tween or a spring of numbers. TS expressions cannot drive audio parameters.',
  },
  OMNI_AUDIO_UNKNOWN_PRESET: {
    summary: 'A synth node names a preset that does not exist.',
    hint: 'Use a name from PRESET_NAMES (whoosh, swoosh, pop, click, tick, riser, impact, chime, typing, success, error, notification), or an inline recipe.',
  },
  OMNI_AUDIO_BAD_RECIPE: {
    summary: 'A synth recipe is malformed.',
    hint: 'A recipe needs a positive duration and at least one layer with an osc, noise or fm source.',
  },
  OMNI_AUDIO_UNKNOWN_ASSET: {
    summary: 'A clip or voice node uses an asset that the composition does not define, or that was not loaded.',
    hint: 'Add an asset of kind "audio" to composition.assets, and load it (loadAudioAssets from @omni/audio/node) before mixing.',
  },
  OMNI_AUDIO_ASSET_LOAD: {
    summary: 'An audio asset could not be read.',
    hint: 'Check that the file exists. Relative paths resolve against the assets base directory; URLs are not read.',
  },
  OMNI_AUDIO_ASSET_HASH: {
    summary: "An audio asset's bytes do not match its sha256.",
    hint: 'Restore the original file, or update the asset sha256 if the change is intended.',
  },
  OMNI_AUDIO_BAD_WAV: {
    summary: 'A file is not a WAV this decoder reads.',
    hint: 'Use PCM WAV (8, 16, 24 or 32-bit integer, or 32 or 64-bit float). Convert other formats first, for example: ffmpeg -i in.mp3 out.wav',
  },
  OMNI_AUDIO_SAMPLE_RATE: {
    summary: 'The audio runs at a sample rate the engine does not support.',
    hint: 'The engine runs at 48000 Hz. Create the AudioContext with { sampleRate: 48000 }; clips at other rates are resampled when loaded.',
  },
  OMNI_AUDIO_UNKNOWN_PLATFORM: {
    summary: 'A loudness target names a platform that is not in the table.',
    hint: 'Use a platform id from LOUDNESS_TARGETS, or give the target in LUFS.',
  },
  OMNI_AUDIO_BAD_PALETTE: {
    summary: 'A sound palette is malformed or lacks the sound that was asked for.',
    hint: 'Give every palette entry a preset name or recipe, and use a role from SOUND_ROLES.',
  },
  OMNI_AUDIO_BAD_ANALYSIS: {
    summary:
      'Audio analysis got input it cannot use: an empty or too short signal, or a beat index that was not found.',
    hint: 'Analyze at least a few seconds of audio, and reference beats by an index the analysis found.',
  },
} as const satisfies Record<string, ErrorInfo>;

export type AudioErrorCode = keyof typeof AUDIO_ERRORS;

/** An audio error with its catalog hint (or a more specific one). */
export function audioError(code: AudioErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { ...options, hint: options.hint ?? AUDIO_ERRORS[code].hint });
}
