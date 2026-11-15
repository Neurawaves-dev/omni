/**
 * TS builders for audio graphs. Parameters accept numbers or core's
 * keyframes(), tween(), spring() and driver() props. `audioGraph` checks the
 * structure (ids, kinds, references, cycles, recipes) and returns plain JSON
 * for `composition({ audio })`; times, anchors and assets are checked when
 * the graph is mixed.
 */
import type { DriverProp, JsonObject, KeyframesProp, OmniError, SpringProp, TweenProp } from '@omni/core';
import { audioError } from '../errors.ts';
import { DEFAULT_PALETTE, paletteSound, type SoundPalette, type SoundRole } from '../synth/palette.ts';
import { isPresetName } from '../synth/presets.ts';
import { checkRecipe } from '../synth/recipe.ts';
import type {
  AudioGraph,
  AudioNode,
  BusNode,
  ClipNode,
  CompressorNode,
  DelayNode,
  DuckNode,
  EqBand,
  EqNode,
  FadeNode,
  GainNode,
  LimiterNode,
  MasterSpec,
  PanNode,
  Param,
  ReverbNode,
  SynthNode,
  VoiceNode,
} from './types.ts';
import { checkStructure } from './validate.ts';

/** A parameter as builders accept it: a number or a core animation prop with number values. */
export type ParamInput = number | KeyframesProp | TweenProp | SpringProp | DriverProp;

/** A node spec with ParamInput in place of Param. */
export type Spec<T> = {
  [K in keyof Omit<T, 'kind'>]: Param extends Omit<T, 'kind'>[K] ? ParamInput : Omit<T, 'kind'>[K];
};

const node = <T extends AudioNode>(kind: T['kind'], spec: object): T => ({ ...spec, kind }) as unknown as T;

export const clip = (spec: Spec<ClipNode>): ClipNode => node('clip', spec);
export const voice = (spec: Spec<VoiceNode>): VoiceNode => node('voice', spec);
export const synth = (spec: Spec<SynthNode>): SynthNode => node('synth', spec);
export const bus = (spec: Spec<BusNode>): BusNode => node('bus', spec);
export const gain = (spec: Spec<GainNode>): GainNode => node('gain', spec);
export const pan = (spec: Spec<PanNode>): PanNode => node('pan', spec);
export const eq = (spec: Omit<Spec<EqNode>, 'bands'> & { bands: Spec<EqBand>[] }): EqNode => node('eq', spec);
export const compressor = (spec: Spec<CompressorNode>): CompressorNode => node('compressor', spec);
export const limiter = (spec: Spec<LimiterNode>): LimiterNode => node('limiter', spec);
export const reverb = (spec: Spec<ReverbNode>): ReverbNode => node('reverb', spec);
/** A feedback delay (kind "delay"; named so it does not clash with core's `delay` time helper). */
export const feedbackDelay = (spec: Spec<DelayNode>): DelayNode => node('delay', spec);
export const duck = (spec: Spec<DuckNode>): DuckNode => node('duck', spec);
export const fade = (spec: Spec<FadeNode>): FadeNode => node('fade', spec);

export type SfxOptions = {
  id: string;
  /** Default: the default palette. */
  palette?: SoundPalette;
  /** dB added to the palette's gain. */
  gain?: number;
  /** Semitones added to the palette's pitch. */
  pitch?: number;
  seed?: number;
  pan?: number;
  meta?: JsonObject;
};

/** A synth node that plays a palette's sound for a role at a time: sfx('appear', at('beat-4'), { id: 'pop-1' }). */
export function sfx(role: SoundRole, start: SynthNode['start'], options: SfxOptions): SynthNode {
  const sound = paletteSound(role, options.palette ?? DEFAULT_PALETTE);
  return synth({
    id: options.id,
    recipe: sound.preset ?? sound.recipe,
    ...(start === undefined ? {} : { start }),
    gain: sound.gain + (options.gain ?? 0),
    pitch: sound.pitch + (options.pitch ?? 0),
    ...(options.seed === undefined ? {} : { seed: options.seed }),
    ...(options.pan === undefined ? {} : { pan: options.pan }),
    meta: {
      ...(options.meta ?? {}),
      sfx: role,
      ...(options.palette === undefined ? {} : { palette: options.palette.id }),
    },
  });
}

/** Report functions and non-finite numbers, which cannot be stored in the IR or sent to a worklet. */
function findNonJson(value: unknown, path: string, issues: OmniError[]): void {
  if (typeof value === 'function') {
    issues.push(
      audioError('OMNI_AUDIO_BAD_PARAM', 'A function cannot be part of an audio graph.', {
        path,
        hint: 'Audio parameters take numbers, keyframes, tweens, springs or drivers; TS expressions cannot reach an AudioWorklet.',
      }),
    );
  } else if (typeof value === 'number' && !Number.isFinite(value)) {
    issues.push(audioError('OMNI_AUDIO_BAD_PARAM', `${value} is not a finite number.`, { path }));
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => {
      findNonJson(v, `${path}[${i}]`, issues);
    });
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) if (v !== undefined) findNonJson(v, `${path}.${k}`, issues);
  }
}

export type AudioGraphInput = {
  /** Nodes as an array (ids from each node) or a record by id. */
  nodes: readonly AudioNode[] | Readonly<Record<string, AudioNode>>;
  output: string;
  master?: MasterSpec;
};

/** Build an audio graph for Composition.audio. Throws the first structural problem, listing all of them. */
export function audioGraph(input: AudioGraphInput): AudioGraph {
  const nodes: Record<string, AudioNode> = {};
  const list = Array.isArray(input.nodes) ? (input.nodes as AudioNode[]) : Object.values(input.nodes);
  const issues: OmniError[] = [];
  for (const n of list) {
    if (n.id in nodes) {
      issues.push(
        audioError('OMNI_AUDIO_INVALID_GRAPH', `Two audio nodes have id "${n.id}".`, { path: `audio.nodes.${n.id}` }),
      );
    }
    nodes[n.id] = n;
  }
  const graph: AudioGraph = {
    version: 1,
    nodes,
    output: input.output,
    ...(input.master === undefined ? {} : { master: input.master }),
  };
  checkStructure(graph, issues);
  findNonJson(graph, 'audio', issues);
  for (const n of list) {
    if (n.kind === 'synth' && typeof n.recipe !== 'string') checkRecipe(n.recipe, `audio.nodes.${n.id}.recipe`, issues);
    if (n.kind === 'synth' && typeof n.recipe === 'string' && !isPresetName(n.recipe)) {
      issues.push(
        audioError('OMNI_AUDIO_UNKNOWN_PRESET', `No synth preset "${n.recipe}".`, {
          path: `audio.nodes.${n.id}.recipe`,
        }),
      );
    }
  }
  const first = issues[0];
  if (first !== undefined) {
    throw audioError(first.code as Parameters<typeof audioError>[0], first.message, {
      ...(first.path === undefined ? {} : { path: first.path }),
      hint: first.hint,
      details: { issues: issues.map((i) => i.toJSON()) },
    });
  }
  return JSON.parse(JSON.stringify(graph)) as AudioGraph;
}
