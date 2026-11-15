/**
 * Per-type code, kept small. Node types need nothing here: the compiler and
 * the schema read their props from the registry. A type whose TS builder
 * does more than node(type, input) registers that builder, so JSON goes
 * through the same checks (text checks its styles; captions builds its
 * keyframes from a narration). Narrations come through a kit that
 * @omni/scene/speech installs, so this package itself stays free of speech.
 */
import type { Anchor, JsonObject, NodeSpec, TimeRef } from '@omni/core';

export type BuilderContext = {
  /** A narration declared under "narrations", by name. Throws OMNI_SCENE_NARRATION when it is missing. */
  narration(name: string): unknown;
  /** The prefix the scene gave that narration's anchors. */
  narrationPrefix(name: string): string;
};

export type NodeBuilder = {
  type: string;
  /** Input keys the builder takes besides the type's props (for example `narration` for captions). */
  keys?: readonly string[];
  /** Build the spec from the node's JSON input (props, structure and extra keys, already converted). */
  build(input: Record<string, unknown>, ctx: BuilderContext): NodeSpec;
};

/** What the compiler needs from @omni/speech to use narrations. */
export type NarrationKit = {
  /** Check loaded narration data and return it, or throw. */
  check(data: unknown): unknown;
  anchors(narration: unknown, options: { start: number; prefix: string }): Record<string, Anchor>;
  /** The anchor id of a cue by verb and target. Throws with a did-you-mean when there is no such cue. */
  cueAnchor(
    narration: unknown,
    verb: string,
    target: string | undefined,
    options: { occurrence: number; prefix: string },
  ): string;
  voiceClip(
    narration: unknown,
    options: {
      id: string;
      asset: string;
      start?: TimeRef;
      gain?: unknown;
      pan?: unknown;
      fadeIn?: number;
      fadeOut?: number;
    },
  ): JsonObject;
};

const builders = new Map<string, NodeBuilder>();
let narrationKit: NarrationKit | undefined;

/** Register a TS builder for a node type, so JSON nodes of that type go through it. */
export function registerNodeBuilder(builder: NodeBuilder): void {
  builders.set(builder.type, builder);
}

export function nodeBuilder(type: string): NodeBuilder | undefined {
  return builders.get(type);
}

/** Install the narration kit (@omni/scene/speech does this when imported). */
export function setNarrationKit(kit: NarrationKit): void {
  narrationKit = kit;
}

export function getNarrationKit(): NarrationKit | undefined {
  return narrationKit;
}
