/**
 * The Omni IR: the serializable form every authoring surface compiles to.
 * `schema/ir.schema.json` is generated from these types (`pnpm -F @omni/core gen:schema`).
 * Times are seconds. The frame index is the canonical time key: t = frame * fps.den / fps.num.
 */
import type { Json, JsonObject } from '../json.ts';

export type NodeId = string;
export type AnchorId = string;
export type AssetId = string;

/** Frames per second as a rational number num/den, for example 30000/1001 for 29.97. */
export type Fps = { num: number; den: number };

export type Composition = {
  irVersion: 1;
  id: string;
  /** Canvas size in pixels. The origin is the top-left corner and y points down. */
  width: number;
  height: number;
  fps: Fps;
  durationFrames: number;
  /** Unsigned 32-bit seed for rng(seed, nodeId, prop). */
  seed: number;
  theme?: ThemeRef;
  root: NodeId;
  nodes: Record<NodeId, Node>;
  anchors: Record<AnchorId, Anchor>;
  audio: AudioGraph;
  assets: Record<AssetId, AssetRef>;
};

export type Node = {
  id: NodeId;
  /** A type from the node-type registry, for example "rect". */
  type: string;
  parent?: NodeId;
  /** Children in draw order (before zIndex sorting). */
  children: NodeId[];
  props: Record<string, Prop>;
  /** Visible while the local time (after the time ops) is in [start, end). */
  window?: [TimeRef, TimeRef];
  /** Maps the parent's timeline to this node's local timeline, applied in order. */
  time?: TimeOp[];
  /** Layout input, owned by @omni/layout. */
  layout?: LayoutSpec;
  /** Free-form data for tools. Never read by evaluation. */
  meta?: JsonObject;
};

/**
 * A prop is a constant JSON value or an animation object. A constant object that
 * itself has a `kind` key must be wrapped in { kind: "const", value }.
 */
export type Prop = Json | ConstProp | KeyframesProp | TweenProp | SpringProp | ExprProp | DriverProp;

export type ConstProp = { kind: 'const'; value: Json };

export type Keyframe = {
  at: TimeRef;
  value: Json;
  /** Easing of the segment that arrives at this keyframe. Default "linear". */
  easing?: Easing;
};

export type KeyframesProp = { kind: 'keyframes'; frames: Keyframe[] };

export type TweenProp = {
  kind: 'tween';
  from: Json;
  to: Json;
  start: TimeRef;
  /** Seconds, at least 0. */
  duration: number;
  easing?: Easing;
};

/** Closed-form damped spring from `from` to `to`, starting at `start`. */
export type SpringProp = {
  kind: 'spring';
  from: Json;
  to: Json;
  start: TimeRef;
  stiffness: number;
  damping: number;
  mass: number;
  /** Initial velocity in progress units per second (1 = the whole distance per second). */
  velocity?: number;
  /** Settle tolerance in progress units. Default 0.0001. */
  precision?: number;
};

/**
 * An expression. `lang: "ts"` holds the function source for inspection and
 * hashing; the function itself is attached at runtime by the TS builders and is
 * never serialized.
 */
export type ExprProp = { kind: 'expr'; lang: string; src: string };

/** A prop bound to an external value stream (live mode). Holds `default` until a sample arrives. */
export type DriverProp = { kind: 'driver'; source: string; default: Json };

export type AnchorRef = {
  anchor: AnchorId;
  /** Seconds added in the anchor's own timeline. */
  offset?: number;
  /** Which edge of the anchor; words have a start and an end. Default "start". */
  edge?: 'start' | 'end';
};

/** A time in seconds, or a reference to an anchor. */
export type TimeRef = number | AnchorRef;

export type Anchor = {
  id: AnchorId;
  kind: 'word' | 'beat' | 'marker' | 'event';
  /** What the anchor points at: the word text, the beat index, the marker or event name. */
  ref: string;
  /** Start time in seconds, once resolved. */
  time?: number;
  /** End time in seconds, for anchors with a duration such as words. */
  end?: number;
  /** The node whose local timeline `time` is measured in. Default: composition time. */
  scope?: NodeId;
};

export type EasingName =
  | 'linear'
  | 'hold'
  | 'ease'
  | 'ease-in'
  | 'ease-out'
  | 'ease-in-out'
  | 'sine-in'
  | 'sine-out'
  | 'sine-in-out'
  | 'quad-in'
  | 'quad-out'
  | 'quad-in-out'
  | 'cubic-in'
  | 'cubic-out'
  | 'cubic-in-out'
  | 'quart-in'
  | 'quart-out'
  | 'quart-in-out'
  | 'quint-in'
  | 'quint-out'
  | 'quint-in-out'
  | 'expo-in'
  | 'expo-out'
  | 'expo-in-out'
  | 'circ-in'
  | 'circ-out'
  | 'circ-in-out'
  | 'back-in'
  | 'back-out'
  | 'back-in-out'
  | 'elastic-in'
  | 'elastic-out'
  | 'elastic-in-out'
  | 'bounce-in'
  | 'bounce-out'
  | 'bounce-in-out';

export type CubicBezierEasing = {
  name: 'cubic-bezier';
  /** [x1, y1, x2, y2], with x1 and x2 in 0..1. */
  points: [number, number, number, number];
};

export type StepsEasing = { name: 'steps'; count: number; position?: 'start' | 'end' };

export type BackEasing = { name: 'back-in' | 'back-out' | 'back-in-out'; overshoot: number };

export type ElasticEasing = {
  name: 'elastic-in' | 'elastic-out' | 'elastic-in-out';
  amplitude?: number;
  period?: number;
};

export type Easing = EasingName | CubicBezierEasing | StepsEasing | BackEasing | ElasticEasing;

/** local = input - by. */
export type ShiftOp = { op: 'shift'; by: TimeRef };
/** local = input * rate. A negative rate plays backwards. */
export type RateOp = { op: 'rate'; rate: number };
export type RampPoint = { at: number; speed: number };
/** local = integral of speed from 0 to input, with speed linear between points (a speed ramp). */
export type RampOp = { op: 'ramp'; points: RampPoint[] };
/** Repeats [0, period). After `count` loops (if set) time stays at the end of the last loop. */
export type LoopOp = { op: 'loop'; period: number; mode?: 'repeat' | 'pingpong'; count?: number };
/** Freezes local time at `at` for `duration` seconds, then continues. */
export type HoldOp = { op: 'hold'; at: number; duration: number };
/** local = keyframes(input): a time remap curve. Values are seconds. */
export type RemapOp = { op: 'remap'; frames: Keyframe[] };

export type TimeOp = ShiftOp | RateOp | RampOp | LoopOp | HoldOp | RemapOp;

/**
 * The composition's theme. With only `id`, the theme resolver looks the id up (the built-ins and registered
 * themes). With `tokens`, the composition carries its own theme: a theme definition as JSON (what
 * `defineTheme` returns) that the resolver validates and uses instead of the lookup, so a generated theme
 * travels with the composition into parallel render workers. `tokens.id` must equal `id`.
 */
export type ThemeRef = { id: string; tokens?: JsonObject };

/** The audio graph, owned by @omni/audio. Core stores and hashes it without reading it. */
export type AudioGraph = JsonObject;

/** Layout input, owned by @omni/layout. */
export type LayoutSpec = JsonObject;

export type AssetRef = {
  /** "image", "video", "audio", "font", or a kind a package defines. */
  kind: string;
  src: string;
  /** Intrinsic size in pixels, for images and video. */
  width?: number;
  height?: number;
  /** Seconds, for audio and video. */
  duration?: number;
  sha256?: string;
};
