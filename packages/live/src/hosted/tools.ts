/**
 * Client tools of the hosted agent engine (R15.8, design 15b): canvas
 * actions and scene queries the platform forwards to the page, which runs
 * them and answers with a compact result. Word-timed visuals stay inline cues,
 * because a tool call ends the spoken segment. The definitions go to the
 * platform at session creation in OpenAI function format; every result is fit
 * under the data channel's 64 KB message limit. Browser-safe.
 */
import type { Json } from '@omni/core';
import type { ToolSpec } from '@omni/llm';
import type { LiveScene } from '../scene/live-scene.ts';
import { encodeMessage, MAX_CLIENT_MESSAGE_BYTES } from './protocol.ts';

export const HOSTED_TOOLS: readonly ToolSpec[] = [
  {
    name: 'scene_state',
    description:
      'The canvas now: every node with its id, type, bounds [x, y, width, height] and visibility. Call it before referring to something you did not draw yourself.',
    parameters: {
      type: 'object',
      properties: { values: { type: 'boolean', description: 'Include the values of live-bound properties.' } },
      additionalProperties: false,
    },
  },
  {
    name: 'snapshot',
    description:
      'A picture of the canvas (or the camera, when the page offers one), for questions about what the viewer sees. The image comes with your next request.',
    parameters: {
      type: 'object',
      properties: { source: { type: 'string', enum: ['canvas', 'camera'] } },
      additionalProperties: false,
    },
  },
  {
    name: 'goto_step',
    description: 'Jump the lesson to a step of its plan, by number or id. The board changes to that step.',
    parameters: {
      type: 'object',
      properties: { step: { type: ['string', 'integer'], description: 'Step number (from 1) or step id.' } },
      required: ['step'],
      additionalProperties: false,
    },
  },
  {
    name: 'reset_board',
    description: 'Fade out everything drawn during the lesson, keeping the base scene.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
];

/** Tool definitions in OpenAI function format, as the platform takes them. */
export function toolDefinitions(tools: readonly ToolSpec[] = HOSTED_TOOLS): Record<string, unknown>[] {
  return tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description ?? '', parameters: t.parameters ?? { type: 'object' } },
  }));
}

export type ClientToolContext = {
  scene: LiveScene;
  /** Session seconds now. */
  time: number;
  /** Aborted when the engine is disposed. */
  signal: AbortSignal;
};

/** A client tool the page runs: arguments in, a JSON result out (throw to report an error to the model). */
export type ClientTool = (args: Record<string, Json>, ctx: ClientToolContext) => Json | Promise<Json>;

/**
 * The client-event message for a result, fit under `limit` bytes: a result
 * with a `nodes` list drops nodes from the end (and says so); anything else
 * too large becomes an error result.
 */
export function fitToolMessage(
  encode: (result: Json, error?: string) => Record<string, unknown>,
  result: Json,
  error?: string,
  limit = MAX_CLIENT_MESSAGE_BYTES,
): { message: Record<string, unknown>; bytes: number; truncated: boolean } {
  let message = encode(result, error);
  let bytes = encodeMessage(message).byteLength;
  if (bytes <= limit) return { message, bytes, truncated: false };
  if (typeof result === 'object' && result !== null && !Array.isArray(result) && Array.isArray(result.nodes)) {
    let nodes = result.nodes as Json[];
    while (nodes.length > 0 && bytes > limit) {
      nodes = nodes.slice(0, Math.floor(nodes.length / 2));
      message = encode({ ...result, nodes, truncated: true, totalNodes: (result.nodes as Json[]).length }, error);
      bytes = encodeMessage(message).byteLength;
    }
    if (bytes <= limit) return { message, bytes, truncated: true };
  }
  const original = bytes;
  message = encode(null, `The result was ${original} bytes, over the ${limit}-byte message limit.`);
  return { message, bytes: encodeMessage(message).byteLength, truncated: true };
}
