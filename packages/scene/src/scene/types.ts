/**
 * The JSON scene format. It mirrors the TS builders one to one: a scene is
 * composition()'s input, a node is a builder call ({ "type": "rect", ...props }),
 * animations are tween(), spring(), keyframes(), driver() and constant() as
 * objects with `kind`, and stagger(), sequence() and nest() are child items.
 * `schema/scene.schema.json` is generated from these types
 * (`pnpm -F @omni/scene gen:schema`); sceneSchema(registry) adds every
 * registered node type's props.
 */
import type { AssetRef, Easing, Fps, Json, JsonObject } from '@omni/core';

export type Scene = {
  /** Ignored by the compiler; editors use it to find the schema. */
  $schema?: string;
  id: string;
  /** Canvas size in pixels. The origin is the top-left corner and y points down. */
  width: number;
  height: number;
  /** Frames per second: a whole number, or { num, den } such as { num: 30000, den: 1001 }. */
  fps: number | Fps;
  /** Seconds, rounded to whole frames. Give this or durationFrames. */
  duration?: number;
  durationFrames?: number;
  /** Unsigned 32-bit seed for rng(), noise() and wiggle(). Default 0. */
  seed?: number;
  /**
   * The look of the scene: `{ "id": "clay" }`. A built-in (terminal, clay, swiss, blueprint, chalk, noir, newsroom,
   * playful, scientific, paper) or a theme registered with registerTheme(). Nodes take their colors, type, shapes
   * and captions from it, and expressions read it with theme('color.accent').
   * With `tokens` (a theme definition such as `defineTheme` returns, whose `id` equals this `id`) the scene carries its own theme:
   * it is checked and used instead of the registry lookup, so it renders in parallel workers and from JSON alone.
   */
  theme?: { id: string; tokens?: JsonObject };
  anchors?: Record<string, SceneAnchor>;
  assets?: Record<string, AssetRef>;
  audio?: SceneAudio;
  /** Narrations made with omni voice, by name: their word and cue anchors join the scene. */
  narrations?: Record<string, SceneNarration>;
  /** The root node. Default: a group with id "root" holding `children`. */
  root?: SceneNode;
  children?: SceneChild[];
};

export type SceneAnchor = {
  kind: 'word' | 'beat' | 'marker' | 'event';
  ref: string;
  /** Start in seconds, once known. */
  time?: number;
  end?: number;
  /** The node whose local timeline `time` is measured in. */
  scope?: string;
  /** Optional; must equal the key. */
  id?: string;
};

export type SceneNarration = {
  /** The narration JSON that omni voice wrote next to its WAV, relative to the scene file. */
  src: string;
  /** Scene time where the voice starts. Default 0. */
  start?: number;
  /** Prepended to the narration's anchor ids. Default "". */
  prefix?: string;
};

/** A time: seconds, an anchor, or a cue of a narration ("verb target", as in the cue script). */
export type SceneTime =
  | number
  | { anchor: string; offset?: number; edge?: 'start' | 'end' }
  | { cue: string; narration?: string; occurrence?: number; offset?: number; edge?: 'start' | 'end' };

export type SceneTween = {
  kind: 'tween';
  from: Json;
  to: Json;
  /** Seconds, at least 0. */
  duration: number;
  /** Default 0. */
  start?: SceneTime;
  /** Default "cubic-in-out". */
  easing?: Easing;
};

/** A spring: physical (stiffness 170, damping 26, mass 1 by default) or perceptual (duration and bounce). */
export type SceneSpring = {
  kind: 'spring';
  from: Json;
  to: Json;
  start?: SceneTime;
  stiffness?: number;
  damping?: number;
  mass?: number;
  duration?: number;
  bounce?: number;
  velocity?: number;
  precision?: number;
};

export type SceneKeyframe =
  | [SceneTime, Json]
  | [SceneTime, Json, Easing]
  | { at: SceneTime; value: Json; easing?: Easing };

export type SceneKeyframes = { kind: 'keyframes'; frames: SceneKeyframe[] };

/** An expression in the Omni expression language, for example "320 + sin(time * 2.2) * 10". */
export type SceneExpr = { kind: 'expr'; src: string };

export type SceneDriver = { kind: 'driver'; source: string; default: Json };

export type SceneConst = { kind: 'const'; value: Json };

export type SceneProp = Json | SceneTween | SceneSpring | SceneKeyframes | SceneExpr | SceneDriver | SceneConst;

export type SceneTimeOp =
  | { op: 'shift'; by: SceneTime }
  | { op: 'rate'; rate: number }
  | { op: 'ramp'; points: { at: number; speed: number }[] }
  | { op: 'loop'; period: number; mode?: 'repeat' | 'pingpong'; count?: number }
  | { op: 'hold'; at: number; duration: number }
  | { op: 'remap'; frames: SceneKeyframe[] };

/** A node: a registered type and its props, side by side, as in the TS builders. */
export type SceneNode = {
  type: string;
  /** One segment: letters, digits, "_", "-", "." and ":". Leave it out for an id derived from the node path. */
  id?: string;
  children?: SceneChild[];
  /** Visible while local time is in [start, end). */
  window?: [SceneTime, SceneTime];
  time?: SceneTimeOp[];
  /** Layout relations and flex item settings (docs/agents/layout.md). */
  layout?: JsonObject;
  meta?: JsonObject;
  [prop: string]: unknown;
};

/** stagger(children, each, { from, start, easing }). */
export type SceneStagger = {
  stagger: number;
  from?: 'start' | 'end' | 'center' | 'edges' | number;
  start?: number;
  easing?: Easing;
  children: SceneChild[];
};

/** sequence(items, { start, gap }): each item plays for its duration, one after another. */
export type SceneSequence = {
  sequence: ({ node: SceneNode; duration: number } | [SceneNode, number])[];
  start?: number;
  gap?: number;
};

/** nest(scene, { id, start, rate, ... }): a whole scene embedded as a group. */
export type SceneNest = {
  nest: Scene;
  id: string;
  start?: SceneTime;
  rate?: number;
  time?: SceneTimeOp[];
  window?: [SceneTime, SceneTime];
  clip?: boolean;
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
  opacity?: number;
};

export type SceneChild = SceneNode | SceneStagger | SceneSequence | SceneNest;

/** An audio node: an @omni/audio node ({ kind, id, ... }), sfx(role, start), or a narration's voice clip. */
export type SceneAudioNode =
  | { kind: string; id: string; [field: string]: unknown }
  | {
      kind: 'sfx';
      id: string;
      role: string;
      start?: SceneTime;
      gain?: number;
      pitch?: number;
      seed?: number;
      pan?: number;
      meta?: JsonObject;
    }
  | {
      kind: 'narration';
      id: string;
      narration: string;
      asset: string;
      start?: SceneTime;
      gain?: number;
      pan?: number;
      fadeIn?: number;
      fadeOut?: number;
    };

export type SceneAudio = {
  nodes: SceneAudioNode[] | Record<string, SceneAudioNode>;
  output: string;
  master?: JsonObject;
};
