/**
 * @omni/audio: the audio graph stored in Composition.audio, and a pure
 * TypeScript DSP (Float32, 48 kHz, 128-sample blocks) that runs unchanged in
 * Node and in an AudioWorklet: synthesis, mixing, ducking, loudness and beats.
 * File I/O is in @omni/audio/node; the worklet module is @omni/audio/worklet.
 */

export {
  type BeatAnalysis,
  type BeatOptions,
  detectBeats,
  ENVELOPE_RATE,
  FRAME,
  HOP,
  onsetEnvelope,
  pickOnsets,
  tempoPeriod,
  trackBeats,
} from './beats/analyze.ts';
export { type BeatAnchorOptions, beatAnchors, beatResolver, parseBeatRef } from './beats/anchors.ts';
export { type AudioData, Block, durationOf, frameCount, interleave, silence, toStereo } from './buffer.ts';
export { BLOCK, CHANNELS, dbToGain, gainToDb, midiToHz, SAMPLE_RATE, toSample } from './constants.ts';
export {
  BIQUAD_TYPES,
  Biquad,
  type BiquadCoefficients,
  type BiquadType,
  biquadCoefficients,
  biquadMagnitude,
  defaultQ,
} from './dsp/biquad.ts';
export { Convolver } from './dsp/convolver.ts';
export { MAX_DELAY_SECONDS, StereoDelay } from './dsp/delay.ts';
export {
  Compressor,
  compressorCurve,
  Ducker,
  type DuckSettings,
  EnvelopeFollower,
  timeCoefficient,
} from './dsp/dynamics.ts';
export { Fft, hann } from './dsp/fft.ts';
export { generateImpulse, type ImpulseSpec, MAX_IMPULSE_SECONDS } from './dsp/impulse.ts';
export { LIMITER_MARGIN_DB, type LimiterOptions, TruePeakLimiter } from './dsp/limiter.ts';
export { channelTruePeak, OVERSAMPLE, OVERSAMPLE_PHASES, OVERSAMPLE_TAPS, truePeaks } from './dsp/oversample.ts';
export { resample, resampleChannel } from './dsp/resample.ts';
export { SVF_TYPES, Svf, type SvfType } from './dsp/svf.ts';
export { AUDIO_ERRORS, type AudioErrorCode, audioError } from './errors.ts';
export {
  type AudioGraphInput,
  audioGraph,
  bus,
  clip,
  compressor,
  duck,
  eq,
  fade,
  feedbackDelay,
  gain,
  limiter,
  type ParamInput,
  pan,
  reverb,
  type SfxOptions,
  type Spec,
  sfx,
  synth,
  voice,
} from './graph/builders.ts';
export {
  type CompiledGraph,
  type CompiledNode,
  type CompileOptions,
  compileGraph,
  type MasterPlan,
  validateGraph,
} from './graph/compile.ts';
export { compileParam, type DriverSamples, type ParamFn } from './graph/params.ts';
export type * from './graph/types.ts';
export { AUDIO_ID, isEmptyAudio, NODE_KINDS, SOURCE_KINDS } from './graph/validate.ts';
export { mixHash } from './hash.ts';
export {
  ABSOLUTE_GATE,
  gatedLoudness,
  integratedLoudness,
  K_WEIGHTING,
  type LoudnessReport,
  measureLoudness,
  RELATIVE_GATE,
} from './loudness/meter.ts';
export { LOUDNESS_TARGETS, type LoudnessTarget, loudnessTarget, PLATFORM_IDS } from './loudness/targets.ts';
export { GraphEngine, MasterStage, MixEngine } from './mix/engine.ts';
export {
  type CompositionMixOptions,
  compositionSeconds,
  type MixOptions,
  type MixReport,
  mix,
  mixComposition,
  type NormalizationReport,
} from './mix/mix.ts';
export { MP3_DECODER_DELAY, MP3_ENCODER_DELAY, type Mp3Priming, mp3Priming, trimMp3Priming } from './mp3.ts';
export { Curve, type CurveSpec, Envelope, type EnvelopeSpec } from './synth/envelope.ts';
export { NOISE_COLORS, Noise, type NoiseColor } from './synth/noise.ts';
export { Oscillator, polyBlamp, polyBlep, WAVES, type Wave, waveSample } from './synth/oscillator.ts';
export {
  checkPalette,
  DEFAULT_PALETTE,
  type PaletteSound,
  paletteSound,
  type ResolvedSound,
  SOUND_ROLES,
  type SoundPalette,
  type SoundRole,
} from './synth/palette.ts';
export { isPresetName, PRESET_NAMES, PRESETS, type PresetName } from './synth/presets.ts';
export { checkRecipe, validRecipe } from './synth/recipe.ts';
export { expandPlay, type Play } from './synth/triggers.ts';
export { panGains, renderRecipe, SynthVoice, type Trigger, triggerEnd } from './synth/voice.ts';
export { decodeWav, encodeWav, WAV_FORMATS, type WavEncodeOptions, type WavFormat, type WavInfo } from './wav.ts';
export {
  createMixProcessorClass,
  PROCESSOR_NAME,
  type ProcessorBase,
  type ProcessorClass,
  type WorkletOptions,
  workletOptions,
} from './worklet/processor.ts';
