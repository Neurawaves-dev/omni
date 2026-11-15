/**
 * The audio graph: the JSON stored in `Composition.audio`. Sources (clip,
 * voice, synth) feed processors through `inputs`; every node's output is
 * stereo at 48 kHz; the `output` node goes through the master stage
 * (normalization and a true-peak limiter) to the mix.
 * `schema/audio-graph.schema.json` is generated from these types
 * (`pnpm -F @omni/audio gen:schema`).
 */
import type { Easing, JsonObject, TimeRef } from '@omni/core';
import type { CurveSpec, EnvelopeSpec } from '../synth/envelope.ts';
import type {
  FilterSpec,
  FmSource,
  LayerSource,
  NoiseSource,
  OscSource,
  RepeatSpec,
  SynthLayer,
  SynthRecipe,
} from '../synth/recipe.ts';

export type {
  CurveSpec,
  EnvelopeSpec,
  FilterSpec,
  FmSource,
  LayerSource,
  NoiseSource,
  OscSource,
  RepeatSpec,
  SynthLayer,
  SynthRecipe,
};

export type AudioNodeId = string;

/** A parameter keyframe: a number at a time (seconds or an anchor reference). */
export type ParamKeyframe = { at: TimeRef; value: number; easing?: Easing };

/** Automation, using core's animation props with number values. Times are composition time. */
export type ParamKeyframes = { kind: 'keyframes'; frames: ParamKeyframe[] };
export type ParamTween = {
  kind: 'tween';
  from: number;
  to: number;
  start: TimeRef;
  duration: number;
  easing?: Easing;
};
export type ParamSpring = {
  kind: 'spring';
  from: number;
  to: number;
  start: TimeRef;
  stiffness: number;
  damping: number;
  mass: number;
  velocity?: number;
  precision?: number;
};
/** Bound to a live value stream (driver samples passed to the mixer); holds `default` until a sample arrives. */
export type ParamDriver = { kind: 'driver'; source: string; default: number };

/**
 * A number, or automation over time. Automation is evaluated at the edges of
 * every 128-sample block and ramped linearly in between.
 */
export type Param = number | ParamKeyframes | ParamTween | ParamSpring | ParamDriver;

type NodeBase = {
  id: AudioNodeId;
  /** Free-form data for tools. Never read by the mixer. */
  meta?: JsonObject;
};

type SourceBase = NodeBase & {
  /** dB. Default 0. */
  gain?: Param;
  /** -1 (left) to 1 (right). Constant power with 0 dB at the center. Default 0. */
  pan?: Param;
};

/** Plays an audio asset. */
export type ClipNode = SourceBase & {
  kind: 'clip';
  /** Id of an asset of kind "audio" in composition.assets. */
  asset: string;
  /** Composition time where playback starts. Default 0. */
  start?: TimeRef;
  /** Seconds into the asset where playback begins. Default 0. */
  offset?: number;
  /** Seconds of the asset to play. Default: to its end (forever when looping). */
  duration?: number;
  /** Loop the played part of the asset until `duration` (or the end of the mix). */
  loop?: boolean;
  /** Seconds of fade at the start and end of the played part. Default 0. */
  fadeIn?: number;
  fadeOut?: number;
};

/** A word in a voice clip, in seconds from the start of the played part. */
export type VoiceWord = { text: string; start: number; end: number };

/**
 * Plays a recorded or synthesized voice line. It mixes like a clip; `words`
 * carry word timings for the speech package (T7) to turn into anchors.
 */
export type VoiceNode = SourceBase & {
  kind: 'voice';
  asset: string;
  start?: TimeRef;
  offset?: number;
  duration?: number;
  fadeIn?: number;
  fadeOut?: number;
  /** The spoken text. */
  text?: string;
  speaker?: string;
  words?: VoiceWord[];
};

/** One note for a synth node: when, which pitch, how long and how hard. */
export type SynthNote = {
  at: TimeRef;
  /** MIDI note number (60 is middle C). Default: the recipe's own note. */
  note?: number;
  /** Seconds the gate stays open. Default: the recipe's duration. */
  duration?: number;
  /** 0..1 linear amplitude. Default 1. */
  velocity?: number;
};

/** Synthesizes a preset or recipe once at `start`, or once per note. */
export type SynthNode = SourceBase & {
  kind: 'synth';
  /** A preset name (see PRESET_NAMES) or an inline recipe. */
  recipe: string | SynthRecipe;
  /** When to play it once. Ignored when `notes` is given. Default 0. */
  start?: TimeRef;
  notes?: SynthNote[];
  /** Semitones added to every note. Default 0. */
  pitch?: number;
  /** Seed for noise and jitter, mixed with the composition seed. Default 0. */
  seed?: number;
};

type ProcessorBase = NodeBase & {
  /** Nodes whose outputs are summed into this one. */
  inputs: AudioNodeId[];
};

/** Sums its inputs, with an optional gain and pan. */
export type BusNode = ProcessorBase & { kind: 'bus'; gain?: Param; pan?: Param };

/** Gain in dB. */
export type GainNode = ProcessorBase & { kind: 'gain'; gain: Param };

/** Constant-power pan or balance, -1..1, 0 dB at the center. */
export type PanNode = ProcessorBase & { kind: 'pan'; pan: Param };

export type EqBandType = 'lowpass' | 'highpass' | 'bandpass' | 'notch' | 'peaking' | 'lowshelf' | 'highshelf';

/** One biquad band (RBJ cookbook). */
export type EqBand = {
  type: EqBandType;
  /** Hz. */
  frequency: Param;
  /** Default 0.707 for pass and shelf filters, 1 otherwise. */
  q?: Param;
  /** dB, for peaking and shelf bands. Default 0. */
  gain?: Param;
};

/** A chain of biquad filters. */
export type EqNode = ProcessorBase & { kind: 'eq'; bands: EqBand[] };

/** A feed-forward compressor; `sidechain` makes another node drive it. */
export type CompressorNode = ProcessorBase & {
  kind: 'compressor';
  /** dBFS. Default -18. */
  threshold?: number;
  /** Default 4. */
  ratio?: number;
  /** Seconds. Default 0.01. */
  attack?: number;
  /** Seconds. Default 0.15. */
  release?: number;
  /** Soft knee width in dB. Default 6. */
  knee?: number;
  /** dB added after compression. Default 0. */
  makeup?: number;
  sidechain?: AudioNodeId;
};

/** A true-peak limiter with 4x oversampled detection and lookahead. */
export type LimiterNode = ProcessorBase & {
  kind: 'limiter';
  /** dBTP. Default -1. */
  ceiling?: number;
  /** Seconds. Default 0.1. */
  release?: number;
};

/** Convolution reverb with an impulse response generated from a seed. */
export type ReverbNode = ProcessorBase & {
  kind: 'reverb';
  /** RT60 in seconds. Default 1.6. */
  decay?: number;
  /** Seconds before the reverb starts. Default 0.012. */
  preDelay?: number;
  /** 0..1: how much faster high frequencies die away. Default 0.5. */
  damping?: number;
  /** 0..1 wet share: output = dry * (1 - mix) + wet * mix. Default 0.3. */
  mix?: number;
  /** Seed for the impulse response, mixed with the composition seed. Default 0. */
  seed?: number;
};

/** A feedback delay. */
export type DelayNode = ProcessorBase & {
  kind: 'delay';
  /** Seconds, up to 4. */
  time: Param;
  /** 0..0.95. Default 0.35. */
  feedback?: number;
  /** 0..1 wet share. Default 0.3. */
  mix?: number;
  /** Low-pass in the feedback path, Hz. Default 8000. */
  damping?: number;
  /** Echoes alternate between the channels. Default false. */
  pingPong?: boolean;
};

/**
 * Lowers its inputs while the sidechain is active: an envelope follower on
 * the sidechain drives a gain between -amount dB and 0 dB, so ducking never
 * raises the signal above its base level.
 */
export type DuckNode = ProcessorBase & {
  kind: 'duck';
  sidechain: AudioNodeId;
  /** dB of reduction while ducked. Default 10. */
  amount?: number;
  /** Sidechain level in dBFS above which ducking starts. Default -40. */
  threshold?: number;
  /** Seconds to duck. Default 0.08. */
  attack?: number;
  /** Seconds to recover. Default 0.4. */
  release?: number;
  /** Seconds to stay ducked after the sidechain falls below the threshold. Default 0.15. */
  hold?: number;
};

export type FadeCurve = 'linear' | 'equal-power' | 'exponential' | 's-curve';

/** A fade from silence (in) or to silence (out). */
export type FadeSpec = { start: TimeRef; duration: number; curve?: FadeCurve };

/** Fades its inputs in and out. Before a fade-in and after a fade-out the output is silent. */
export type FadeNode = ProcessorBase & { kind: 'fade'; in?: FadeSpec; out?: FadeSpec };

export type AudioNode =
  | ClipNode
  | VoiceNode
  | SynthNode
  | BusNode
  | GainNode
  | PanNode
  | EqNode
  | CompressorNode
  | LimiterNode
  | ReverbNode
  | DelayNode
  | DuckNode
  | FadeNode;

export type AudioNodeKind = AudioNode['kind'];

/** Loudness normalization of the whole mix: a target in LUFS, or a platform id from LOUDNESS_TARGETS. */
export type NormalizeSpec = { target: number } | { platform: string };

export type MasterSpec = {
  /** dB applied to the output node before normalization. Default 0. */
  gain?: number;
  /** Default: none. */
  normalize?: NormalizeSpec;
  /** Default: on, with a ceiling of -1 dBTP. false turns it off. */
  limiter?: false | { ceiling?: number; release?: number };
};

export type AudioGraph = {
  version: 1;
  nodes: { [id: AudioNodeId]: AudioNode };
  /** The node that feeds the master stage. */
  output: AudioNodeId;
  master?: MasterSpec;
};

/** What `Composition.audio` holds: an audio graph, or an empty object for no audio. */
export type CompositionAudio = AudioGraph | { [key: string]: never };
