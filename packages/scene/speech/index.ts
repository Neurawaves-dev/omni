/**
 * @omni/scene/speech: narrations in JSON scenes. Importing it installs the
 * narration kit (word and cue anchors, { "cue": "show dot" } times,
 * { "kind": "narration" } voice clips) and the captions builder, so a
 * { "type": "captions", "narration": "vo" } node goes through captions()
 * as in TS. Node-only, like @omni/speech itself.
 */
import { type JsonObject, type NodeSpec, node } from '@omni/core';
import {
  type CaptionsInput,
  captions,
  cueAnchor,
  type NarrationData,
  narrationAnchors,
  parseNarrationData,
  voiceClip,
} from '@omni/speech';
import { type NarrationKit, type NodeBuilder, registerNodeBuilder, setNarrationKit } from '../src/index.ts';

export const SPEECH_NARRATION_KIT: NarrationKit = {
  check: (data) => parseNarrationData(data),
  anchors: (n, options) => narrationAnchors(n as NarrationData, options),
  cueAnchor: (n, verb, target, options) => cueAnchor(n as NarrationData, verb, target, options),
  voiceClip: (n, options) =>
    voiceClip(n as NarrationData, options as Parameters<typeof voiceClip>[1]) as unknown as JsonObject,
};

/** Keys captions() takes besides the captions node's props. */
const CAPTION_KEYS = [
  'narration',
  'prefix',
  'format',
  'maxChars',
  'maxLines',
  'minDuration',
  'maxDuration',
  'linger',
] as const;

export const CAPTIONS_BUILDER: NodeBuilder = {
  type: 'captions',
  keys: CAPTION_KEYS,
  build(input, ctx): NodeSpec {
    if (input.narration === undefined) return node('captions', input as never);
    const name = input.narration;
    if (typeof name !== 'string') throw new TypeError('narration must be the name of a narration under "narrations"');
    return captions({
      ...(input as Omit<CaptionsInput, 'narration'>),
      narration: ctx.narration(name) as NarrationData,
      ...(input.prefix === undefined ? { prefix: ctx.narrationPrefix(name) } : {}),
    });
  },
};

let installed = false;

/** Install the narration kit and the captions builder (once; importing this module does it). */
export function registerSceneSpeech(): void {
  if (installed) return;
  installed = true;
  setNarrationKit(SPEECH_NARRATION_KIT);
  registerNodeBuilder(CAPTIONS_BUILDER);
}

registerSceneSpeech();
