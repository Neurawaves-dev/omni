/** Structural checks of an audio graph: shape, ids, kinds, references, cycles and reachability. */
import { didYouMean, type OmniError } from '@omni/core';
import { audioError } from '../errors.ts';
import type { AudioGraph, AudioNodeKind } from './types.ts';

export const NODE_KINDS = [
  'clip',
  'voice',
  'synth',
  'bus',
  'gain',
  'pan',
  'eq',
  'compressor',
  'limiter',
  'reverb',
  'delay',
  'duck',
  'fade',
] as const satisfies readonly AudioNodeKind[];

export const SOURCE_KINDS: ReadonlySet<string> = new Set(['clip', 'voice', 'synth']);

/** Audio node ids: letters, digits and _ . : - /, starting with a letter, digit or _. */
export const AUDIO_ID = /^[A-Za-z0-9_][A-Za-z0-9_.:/-]*$/;

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** True when `audio` is the empty object (or has no nodes): the composition has no sound. */
export function isEmptyAudio(audio: unknown): boolean {
  if (!isObject(audio)) return false;
  if (Object.keys(audio).length === 0) return true;
  return isObject(audio.nodes) && Object.keys(audio.nodes).length === 0;
}

/** The nodes a node reads: its inputs, then its sidechain. */
export function edgesOf(node: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (Array.isArray(node.inputs)) for (const id of node.inputs) if (typeof id === 'string') out.push(id);
  if (typeof node.sidechain === 'string') out.push(node.sidechain);
  return out;
}

/**
 * Check the graph's structure. Returns the ids of the nodes that reach `output`
 * (default graph.output), dependencies first, or undefined when the structure
 * is too broken to order.
 */
export function checkStructure(graph: unknown, issues: OmniError[], output?: string): string[] | undefined {
  const add = (
    code: Parameters<typeof audioError>[0],
    message: string,
    path: string,
    details?: Record<string, unknown>,
  ) => issues.push(audioError(code, message, { path, ...(details === undefined ? {} : { details }) }));
  if (!isObject(graph)) {
    add('OMNI_AUDIO_INVALID_GRAPH', 'The audio graph must be an object.', 'audio');
    return undefined;
  }
  if (graph.version !== 1) {
    add('OMNI_AUDIO_INVALID_GRAPH', `version must be 1, got ${JSON.stringify(graph.version)}.`, 'audio.version');
  }
  if (!isObject(graph.nodes)) {
    add('OMNI_AUDIO_INVALID_GRAPH', 'nodes must be an object of nodes by id.', 'audio.nodes');
    return undefined;
  }
  const nodes = graph.nodes;
  const ids = Object.keys(nodes);
  let broken = false;
  for (const id of ids) {
    const path = `audio.nodes.${id}`;
    const node = nodes[id];
    if (!isObject(node)) {
      add('OMNI_AUDIO_INVALID_GRAPH', 'A node must be an object.', path);
      broken = true;
      continue;
    }
    if (node.id !== id) add('OMNI_AUDIO_INVALID_GRAPH', `The node's id must equal its key "${id}".`, `${path}.id`);
    if (!AUDIO_ID.test(id))
      add('OMNI_AUDIO_INVALID_GRAPH', `Node id "${id}" has characters that are not allowed.`, path);
    const kind = node.kind;
    if (typeof kind !== 'string' || !(NODE_KINDS as readonly string[]).includes(kind)) {
      add(
        'OMNI_AUDIO_UNKNOWN_KIND',
        `Unknown node kind ${JSON.stringify(kind)}.${typeof kind === 'string' ? didYouMean(kind, NODE_KINDS) : ''}`,
        `${path}.kind`,
      );
      broken = true;
      continue;
    }
    const source = SOURCE_KINDS.has(kind);
    if (source) {
      if (node.inputs !== undefined) add('OMNI_AUDIO_INVALID_GRAPH', `A ${kind} node has no inputs.`, `${path}.inputs`);
    } else if (
      !Array.isArray(node.inputs) ||
      node.inputs.length === 0 ||
      node.inputs.some((i) => typeof i !== 'string')
    ) {
      add('OMNI_AUDIO_INVALID_GRAPH', `A ${kind} node needs inputs: a non-empty array of node ids.`, `${path}.inputs`);
      broken = true;
      continue;
    }
    if (!source) {
      const seen = new Set<string>();
      (node.inputs as string[]).forEach((input, i) => {
        if (seen.has(input))
          add('OMNI_AUDIO_INVALID_GRAPH', `Input "${input}" is listed twice.`, `${path}.inputs[${i}]`);
        seen.add(input);
        if (!(input in nodes)) {
          add('OMNI_AUDIO_UNKNOWN_NODE', `No audio node "${input}".${didYouMean(input, ids)}`, `${path}.inputs[${i}]`);
          broken = true;
        }
      });
    }
    const needsSidechain = kind === 'duck';
    if (node.sidechain !== undefined || needsSidechain) {
      if (kind !== 'duck' && kind !== 'compressor') {
        add('OMNI_AUDIO_INVALID_GRAPH', `A ${kind} node has no sidechain.`, `${path}.sidechain`);
      } else if (typeof node.sidechain !== 'string') {
        add('OMNI_AUDIO_INVALID_GRAPH', `A ${kind} node needs a sidechain node id.`, `${path}.sidechain`);
        broken = true;
      } else if (!(node.sidechain in nodes)) {
        add(
          'OMNI_AUDIO_UNKNOWN_NODE',
          `No audio node "${node.sidechain}".${didYouMean(node.sidechain, ids)}`,
          `${path}.sidechain`,
        );
        broken = true;
      }
    }
  }
  const target = output ?? graph.output;
  if (typeof target !== 'string') {
    add('OMNI_AUDIO_INVALID_GRAPH', 'output must name the node that feeds the master stage.', 'audio.output');
    return undefined;
  }
  if (!(target in nodes)) {
    add(
      'OMNI_AUDIO_UNKNOWN_NODE',
      `The output node "${target}" does not exist.${didYouMean(target, ids)}`,
      'audio.output',
    );
    return undefined;
  }
  if (broken) return undefined;

  // Depth-first from the output: finds cycles, and orders dependencies first.
  const state = new Map<string, 'open' | 'done'>();
  const order: string[] = [];
  let cyclic = false;
  const visit = (id: string, trail: string[]): void => {
    const s = state.get(id);
    if (s === 'done') return;
    if (s === 'open') {
      const loop = [...trail.slice(trail.indexOf(id)), id];
      add('OMNI_AUDIO_CYCLE', `Audio nodes form a loop: ${loop.join(' -> ')}.`, `audio.nodes.${id}`, { cycle: loop });
      cyclic = true;
      return;
    }
    state.set(id, 'open');
    for (const dep of edgesOf(nodes[id] as Record<string, unknown>)) visit(dep, [...trail, id]);
    state.set(id, 'done');
    order.push(id);
  };
  visit(target, []);
  if (cyclic) return undefined;
  if (output === undefined) {
    for (const id of ids) {
      if (!state.has(id)) {
        add('OMNI_AUDIO_UNUSED_NODE', `Node "${id}" does not reach the output "${target}".`, `audio.nodes.${id}`);
      }
    }
  }
  return order;
}

/** The graph's output node id (or the override). */
export function outputOf(graph: AudioGraph, output?: string): string {
  return output ?? graph.output;
}
