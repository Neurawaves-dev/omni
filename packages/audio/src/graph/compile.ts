/**
 * Compiling an audio graph into processors: every parameter, time and recipe
 * is checked and resolved once, nodes are ordered dependencies first, and
 * branches with different latency (limiters look ahead) are delayed to line
 * up, so every node hears its inputs in step.
 */
import { type Anchor, anchorTable, didYouMean, type OmniError, rng } from '@omni/core';
import { type AudioData, toStereo } from '../buffer.ts';
import { SAMPLE_RATE, toSample } from '../constants.ts';
import { BIQUAD_TYPES, type BiquadType, defaultQ } from '../dsp/biquad.ts';
import { generateImpulse } from '../dsp/impulse.ts';
import type { LimiterOptions } from '../dsp/limiter.ts';
import { resample } from '../dsp/resample.ts';
import { audioError } from '../errors.ts';
import { loudnessTarget, PLATFORM_IDS } from '../loudness/targets.ts';
import { CompressorProcessor, DuckProcessor, LimiterProcessor } from '../nodes/dynamics.ts';
import { BusProcessor, EqProcessor, FadeProcessor, type FadeSettings } from '../nodes/effects.ts';
import { BlockDelay, type Processor } from '../nodes/processor.ts';
import { ClipSource, SynthSource } from '../nodes/sources.ts';
import { DelayProcessor, ReverbProcessor } from '../nodes/space.ts';
import { isPresetName, PRESET_NAMES, PRESETS } from '../synth/presets.ts';
import { checkRecipe, type SynthRecipe } from '../synth/recipe.ts';
import { expandPlay } from '../synth/triggers.ts';
import type { Trigger } from '../synth/voice.ts';
import { compileParam, type DriverSamples, type ParamContext, type ParamFn, RANGES, resolveTime } from './params.ts';
import type { AudioGraph, AudioNodeKind, FadeCurve } from './types.ts';
import { checkStructure } from './validate.ts';

export type CompileOptions = {
  /** Length of the mix in seconds. */
  duration: number;
  /** The composition's anchors, for times given as anchor references. */
  anchors?: Readonly<Record<string, Anchor>>;
  /** Decoded audio for clip and voice assets, by asset id. Other sample rates are resampled to 48 kHz. */
  assets?: Readonly<Record<string, AudioData>>;
  /** The composition seed. Default 0. */
  seed?: number;
  /** Samples for driver parameters. */
  drivers?: Readonly<Record<string, DriverSamples>>;
  /** Render this node instead of graph.output (nodes that do not reach it are allowed). */
  output?: string;
};

export type Link = { index: number; delay: BlockDelay | null };

export type CompiledNode = {
  id: string;
  kind: AudioNodeKind;
  processor: Processor;
  inputs: Link[];
  sidechain: Link | null;
  /** Latency of the node's inputs: its block times run this many samples behind the mix. */
  offset: number;
  /** offset plus the processor's own latency. */
  latency: number;
};

export type MasterPlan = {
  /** dB applied to the output node. */
  gainDb: number;
  normalize: { target: number; platform: string | null } | null;
  limiter: Required<LimiterOptions> | null;
};

export type CompiledGraph = {
  nodes: CompiledNode[];
  /** Index of the output node in `nodes`. */
  output: number;
  /** Latency of the output node in samples (before the master stage). */
  latency: number;
  /** Frames in the mix. */
  frames: number;
  master: MasterPlan;
};

const FADE_CURVES: readonly FadeCurve[] = ['linear', 'equal-power', 'exponential', 's-curve'];

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Check every problem of a graph without building processors for use. */
export function validateGraph(graph: unknown, options: CompileOptions): OmniError[] {
  return compileGraphInternal(graph, options).issues;
}

/** Compile a graph, or throw its first problem with every problem in details.issues. */
export function compileGraph(graph: AudioGraph, options: CompileOptions): CompiledGraph {
  const { compiled, issues } = compileGraphInternal(graph, options);
  const first = issues[0];
  if (first !== undefined || compiled === undefined) {
    const error = first ?? audioError('OMNI_AUDIO_INVALID_GRAPH', 'The audio graph could not be compiled.');
    throw audioError(error.code as Parameters<typeof audioError>[0], error.message, {
      ...(error.path === undefined ? {} : { path: error.path }),
      hint: error.hint,
      details: { issues: issues.map((issue) => issue.toJSON()) },
    });
  }
  return compiled;
}

function compileGraphInternal(
  graph: unknown,
  options: CompileOptions,
): { compiled: CompiledGraph | undefined; issues: OmniError[] } {
  const issues: OmniError[] = [];
  if (!Number.isFinite(options.duration) || options.duration < 0) {
    issues.push(
      audioError('OMNI_AUDIO_INVALID_GRAPH', `The mix duration must be >= 0 seconds, got ${options.duration}.`),
    );
    return { compiled: undefined, issues };
  }
  const order = checkStructure(graph, issues, options.output);
  const master = isObject(graph) ? checkMaster(graph.master, issues) : null;
  if (order === undefined || master === null) return { compiled: undefined, issues };
  const g = graph as AudioGraph;
  const ctx: ParamContext = {
    table: anchorTable({ anchors: (options.anchors ?? {}) as Record<string, Anchor> }),
    drivers: options.drivers ?? {},
    issues,
  };
  const seed = options.seed ?? 0;
  const index = new Map<string, number>();
  const nodes: CompiledNode[] = [];
  for (const id of order) {
    const node = g.nodes[id] as unknown as Record<string, unknown>;
    const processor = buildProcessor(id, node, ctx, options, seed);
    if (processor === undefined) continue;
    const links = (Array.isArray(node.inputs) ? (node.inputs as string[]) : []).map((input) => ({
      index: index.get(input) ?? -1,
      delay: null as BlockDelay | null,
    }));
    const side =
      typeof node.sidechain === 'string'
        ? { index: index.get(node.sidechain) ?? -1, delay: null as BlockDelay | null }
        : null;
    const all = side === null ? links : [...links, side];
    if (all.some((l) => l.index < 0)) continue;
    const offset = all.reduce((m, l) => Math.max(m, (nodes[l.index] as CompiledNode).latency), 0);
    for (const l of all) {
      const lag = offset - (nodes[l.index] as CompiledNode).latency;
      if (lag > 0) l.delay = new BlockDelay(lag);
    }
    index.set(id, nodes.length);
    nodes.push({
      id,
      kind: node.kind as AudioNodeKind,
      processor,
      inputs: links,
      sidechain: side,
      offset,
      latency: offset + processor.latency,
    });
  }
  const outputId = options.output ?? g.output;
  const output = index.get(outputId);
  if (issues.length > 0 || output === undefined) return { compiled: undefined, issues };
  return {
    compiled: {
      nodes,
      output,
      latency: (nodes[output] as CompiledNode).latency,
      frames: toSample(options.duration),
      master,
    },
    issues,
  };
}

function checkMaster(value: unknown, issues: OmniError[]): MasterPlan | null {
  const bad = (message: string, path: string): null => {
    issues.push(audioError('OMNI_AUDIO_INVALID_GRAPH', message, { path }));
    return null;
  };
  const plan: MasterPlan = { gainDb: 0, normalize: null, limiter: { ceiling: -1, release: 0.1 } };
  if (value === undefined) return plan;
  if (!isObject(value)) return bad('master must be { gain?, normalize?, limiter? }.', 'audio.master');
  if (value.gain !== undefined) {
    if (typeof value.gain !== 'number' || !Number.isFinite(value.gain) || value.gain < -60 || value.gain > 24) {
      return bad('master.gain must be dB in [-60, 24].', 'audio.master.gain');
    }
    plan.gainDb = value.gain;
  }
  const n = value.normalize;
  if (n !== undefined) {
    if (!isObject(n)) return bad('normalize must be { target } (LUFS) or { platform }.', 'audio.master.normalize');
    if (typeof n.platform === 'string') {
      try {
        plan.normalize = { target: loudnessTarget(n.platform).integrated, platform: n.platform };
      } catch (error) {
        issues.push(
          audioError('OMNI_AUDIO_UNKNOWN_PLATFORM', (error as Error).message, {
            path: 'audio.master.normalize.platform',
            details: { platforms: PLATFORM_IDS },
          }),
        );
        return null;
      }
    } else if (typeof n.target === 'number' && Number.isFinite(n.target) && n.target >= -60 && n.target <= -5) {
      plan.normalize = { target: n.target, platform: null };
    } else {
      return bad('normalize.target must be LUFS in [-60, -5], or give a platform.', 'audio.master.normalize');
    }
  }
  const lim = value.limiter;
  if (lim === false) plan.limiter = null;
  else if (lim !== undefined) {
    if (!isObject(lim)) return bad('limiter must be false or { ceiling?, release? }.', 'audio.master.limiter');
    const ceiling = lim.ceiling ?? -1;
    const release = lim.release ?? 0.1;
    if (typeof ceiling !== 'number' || !Number.isFinite(ceiling) || ceiling < -24 || ceiling > 0) {
      return bad('limiter.ceiling must be dBTP in [-24, 0].', 'audio.master.limiter.ceiling');
    }
    if (typeof release !== 'number' || !Number.isFinite(release) || release < 0.001 || release > 5) {
      return bad('limiter.release must be seconds in [0.001, 5].', 'audio.master.limiter.release');
    }
    plan.limiter = { ceiling, release };
  }
  return plan;
}

/** A plain number field with a default and a range; problems are recorded. */
function field(
  node: Record<string, unknown>,
  key: string,
  path: string,
  min: number,
  max: number,
  fallback: number,
  issues: OmniError[],
): number {
  const v = node[key];
  if (v === undefined) return fallback;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    issues.push(
      audioError('OMNI_AUDIO_BAD_PARAM', `must be a number in [${min}, ${max}], got ${JSON.stringify(v)}.`, {
        path: `${path}.${key}`,
      }),
    );
    return fallback;
  }
  return v;
}

function buildProcessor(
  id: string,
  node: Record<string, unknown>,
  ctx: ParamContext,
  options: CompileOptions,
  seed: number,
): Processor | undefined {
  const path = `audio.nodes.${id}`;
  const issues = ctx.issues;
  const param = (key: string, range: { min: number; max: number }, fallback: number, at = path): ParamFn =>
    compileParam((node as Record<string, unknown>)[key], ctx, `${at}.${key}`, range, fallback);
  const num = (key: string, min: number, max: number, fallback: number): number =>
    field(node, key, path, min, max, fallback, issues);
  const kind = node.kind as AudioNodeKind;
  switch (kind) {
    case 'clip':
    case 'voice': {
      const assetId = node.asset;
      if (typeof assetId !== 'string' || assetId.length === 0) {
        issues.push(
          audioError('OMNI_AUDIO_INVALID_GRAPH', `A ${kind} node needs an asset id.`, { path: `${path}.asset` }),
        );
        return undefined;
      }
      const loaded = options.assets?.[assetId];
      if (loaded === undefined) {
        const known = Object.keys(options.assets ?? {});
        issues.push(
          audioError(
            'OMNI_AUDIO_UNKNOWN_ASSET',
            `Audio asset "${assetId}" is not loaded.${didYouMean(assetId, known)}`,
            {
              path: `${path}.asset`,
            },
          ),
        );
        return undefined;
      }
      const data = toStereo(resample(loaded, SAMPLE_RATE));
      const start = resolveTime(node.start ?? 0, ctx, `${path}.start`);
      const offset = num('offset', 0, 86_400, 0);
      const duration = node.duration === undefined ? undefined : num('duration', 1e-6, 86_400, 1);
      const loop = kind === 'clip' && node.loop === true;
      if (node.loop !== undefined && typeof node.loop !== 'boolean') {
        issues.push(audioError('OMNI_AUDIO_BAD_PARAM', 'loop must be true or false.', { path: `${path}.loop` }));
      }
      if (kind === 'voice') checkWords(node.words, `${path}.words`, issues);
      const fadeIn = num('fadeIn', 0, 3600, 0);
      const fadeOut = num('fadeOut', 0, 3600, 0);
      const left = data.channels[0] as Float32Array;
      const offsetSamples = toSample(offset);
      const available = Math.max(0, left.length - offsetSamples);
      const length =
        duration === undefined
          ? loop
            ? Number.POSITIVE_INFINITY
            : available
          : loop
            ? toSample(duration)
            : Math.min(toSample(duration), available);
      return new ClipSource({
        left,
        right: data.channels[1] as Float32Array,
        start: Number.isFinite(start) ? toSample(start) : 0,
        offset: offsetSamples,
        length,
        loop,
        fadeIn: toSample(fadeIn),
        fadeOut: toSample(fadeOut),
        gain: param('gain', RANGES.gain, 0),
        pan: param('pan', RANGES.pan, 0),
      });
    }
    case 'synth': {
      const recipe = synthRecipe(node.recipe, `${path}.recipe`, issues);
      const pitch = num('pitch', -48, 48, 0);
      const nodeSeed = node.seed === undefined ? 0 : num('seed', 0, 0xffffffff, 0);
      if (recipe === undefined) return undefined;
      const plays: { at: number; note: number | undefined; duration: number; velocity: number }[] = [];
      if (node.notes !== undefined) {
        if (!Array.isArray(node.notes)) {
          issues.push(
            audioError('OMNI_AUDIO_INVALID_GRAPH', 'notes must be an array of { at, note?, duration?, velocity? }.', {
              path: `${path}.notes`,
            }),
          );
          return undefined;
        }
        node.notes.forEach((note: unknown, i: number) => {
          const at = `${path}.notes[${i}]`;
          if (!isObject(note)) {
            issues.push(
              audioError('OMNI_AUDIO_INVALID_GRAPH', 'A note is { at, note?, duration?, velocity? }.', { path: at }),
            );
            return;
          }
          plays.push({
            at: resolveTime(note.at, ctx, `${at}.at`),
            note: note.note === undefined ? undefined : field(note, 'note', at, 0, 127, 60, issues),
            duration: field(note, 'duration', at, 0, 600, recipe.duration, issues),
            velocity: field(note, 'velocity', at, 0, 1, 1, issues),
          });
        });
      } else {
        plays.push({
          at: resolveTime(node.start ?? 0, ctx, `${path}.start`),
          note: undefined,
          duration: recipe.duration,
          velocity: 1,
        });
      }
      const base = recipe.note ?? 69;
      const triggers: Trigger[] = [];
      plays.forEach((play, i) => {
        if (!Number.isFinite(play.at)) return;
        const semitones = (play.note === undefined ? 0 : play.note - base) + pitch;
        const streamKey = (key: string) => rng(seed, `audio/${id}`, `${nodeSeed}/${i}/${key}`);
        triggers.push(
          ...expandPlay(
            {
              start: toSample(play.at),
              recipe,
              ratio: 2 ** (semitones / 12),
              amplitude: play.velocity,
              gate: play.duration,
            },
            streamKey,
          ),
        );
      });
      return new SynthSource(triggers, param('gain', RANGES.gain, 0), param('pan', RANGES.pan, 0));
    }
    case 'bus':
      return new BusProcessor(param('gain', RANGES.gain, 0), param('pan', RANGES.pan, 0));
    case 'gain':
      if (node.gain === undefined)
        issues.push(audioError('OMNI_AUDIO_BAD_PARAM', 'A gain node needs gain (dB).', { path: `${path}.gain` }));
      return new BusProcessor(param('gain', RANGES.gain, 0), param('pan', RANGES.pan, 0));
    case 'pan':
      if (node.pan === undefined)
        issues.push(audioError('OMNI_AUDIO_BAD_PARAM', 'A pan node needs pan (-1..1).', { path: `${path}.pan` }));
      return new BusProcessor(param('gain', RANGES.gain, 0), param('pan', RANGES.pan, 0));
    case 'eq': {
      if (!Array.isArray(node.bands) || node.bands.length === 0) {
        issues.push(
          audioError('OMNI_AUDIO_INVALID_GRAPH', 'An eq node needs bands: [{ type, frequency, q?, gain? }].', {
            path: `${path}.bands`,
          }),
        );
        return undefined;
      }
      const bands = node.bands.map((band: unknown, i: number) => {
        const at = `${path}.bands[${i}]`;
        const b = isObject(band) ? band : {};
        const type = b.type;
        if (typeof type !== 'string' || !(BIQUAD_TYPES as readonly string[]).includes(type)) {
          issues.push(
            audioError(
              'OMNI_AUDIO_BAD_PARAM',
              `type must be one of ${BIQUAD_TYPES.join(', ')}.${typeof type === 'string' ? didYouMean(type, BIQUAD_TYPES) : ''}`,
              { path: `${at}.type` },
            ),
          );
        }
        const t = (BIQUAD_TYPES as readonly string[]).includes(type as string) ? (type as BiquadType) : 'peaking';
        if (b.frequency === undefined)
          issues.push(
            audioError('OMNI_AUDIO_BAD_PARAM', 'A band needs a frequency (Hz).', { path: `${at}.frequency` }),
          );
        return {
          type: t,
          frequency: compileParam(b.frequency, ctx, `${at}.frequency`, RANGES.frequency, 1000),
          q: compileParam(b.q, ctx, `${at}.q`, RANGES.q, defaultQ(t)),
          gain: compileParam(b.gain, ctx, `${at}.gain`, RANGES.eqGain, 0),
        };
      });
      return new EqProcessor(bands);
    }
    case 'compressor':
      return new CompressorProcessor({
        threshold: num('threshold', -100, 0, -18),
        ratio: num('ratio', 1, 100, 4),
        attack: num('attack', 0, 1, 0.01),
        release: num('release', 0, 5, 0.15),
        knee: num('knee', 0, 24, 6),
        makeup: num('makeup', -24, 24, 0),
      });
    case 'limiter':
      return new LimiterProcessor({ ceiling: num('ceiling', -24, 0, -1), release: num('release', 0.001, 5, 0.1) });
    case 'reverb': {
      const decay = num('decay', 0.05, 8, 1.6);
      const preDelay = num('preDelay', 0, 0.5, 0.012);
      const damping = num('damping', 0, 1, 0.5);
      const mix = num('mix', 0, 1, 0.3);
      const nodeSeed = node.seed === undefined ? 0 : num('seed', 0, 0xffffffff, 0);
      const ir = generateImpulse(
        { decay, preDelay, damping },
        rng(seed, `audio/${id}`, `${nodeSeed}/ir/l`),
        rng(seed, `audio/${id}`, `${nodeSeed}/ir/r`),
      );
      return new ReverbProcessor(ir, mix);
    }
    case 'delay': {
      if (node.time === undefined)
        issues.push(audioError('OMNI_AUDIO_BAD_PARAM', 'A delay node needs time (seconds).', { path: `${path}.time` }));
      if (node.pingPong !== undefined && typeof node.pingPong !== 'boolean') {
        issues.push(
          audioError('OMNI_AUDIO_BAD_PARAM', 'pingPong must be true or false.', { path: `${path}.pingPong` }),
        );
      }
      return new DelayProcessor(
        {
          feedback: num('feedback', 0, 0.95, 0.35),
          mix: num('mix', 0, 1, 0.3),
          damping: num('damping', 100, 24_000, 8000),
          pingPong: node.pingPong === true,
        },
        param('time', RANGES.delayTime, 0.25),
      );
    }
    case 'duck':
      return new DuckProcessor({
        amount: num('amount', 0, 60, 10),
        threshold: num('threshold', -100, 0, -40),
        attack: num('attack', 0.001, 2, 0.08),
        release: num('release', 0.01, 5, 0.4),
        hold: num('hold', 0, 5, 0.15),
      });
    case 'fade': {
      const settings: FadeSettings = {};
      for (const side of ['in', 'out'] as const) {
        const spec = node[side];
        if (spec === undefined) continue;
        const at = `${path}.${side}`;
        if (!isObject(spec)) {
          issues.push(audioError('OMNI_AUDIO_INVALID_GRAPH', 'A fade is { start, duration, curve? }.', { path: at }));
          continue;
        }
        const start = resolveTime(spec.start, ctx, `${at}.start`);
        const duration = field(spec, 'duration', at, 0, 3600, 1, issues);
        const curve = spec.curve ?? 'equal-power';
        if (!FADE_CURVES.includes(curve as FadeCurve)) {
          issues.push(
            audioError('OMNI_AUDIO_BAD_PARAM', `curve must be one of ${FADE_CURVES.join(', ')}.`, {
              path: `${at}.curve`,
            }),
          );
        }
        settings[side] = {
          start: Number.isFinite(start) ? start : 0,
          duration,
          curve: FADE_CURVES.includes(curve as FadeCurve) ? (curve as FadeCurve) : 'equal-power',
        };
      }
      if (settings.in === undefined && settings.out === undefined) {
        issues.push(audioError('OMNI_AUDIO_INVALID_GRAPH', 'A fade node needs in, out or both.', { path }));
      }
      return new FadeProcessor(settings);
    }
  }
}

function synthRecipe(value: unknown, path: string, issues: OmniError[]): SynthRecipe | undefined {
  if (typeof value === 'string') {
    if (isPresetName(value)) return PRESETS[value];
    issues.push(
      audioError('OMNI_AUDIO_UNKNOWN_PRESET', `No synth preset "${value}".${didYouMean(value, PRESET_NAMES)}`, {
        path,
      }),
    );
    return undefined;
  }
  const before = issues.length;
  checkRecipe(value, path, issues);
  return issues.length === before ? (value as SynthRecipe) : undefined;
}

function checkWords(words: unknown, path: string, issues: OmniError[]): void {
  if (words === undefined) return;
  if (!Array.isArray(words)) {
    issues.push(audioError('OMNI_AUDIO_INVALID_GRAPH', 'words must be an array of { text, start, end }.', { path }));
    return;
  }
  words.forEach((w: unknown, i: number) => {
    const ok =
      isObject(w) &&
      typeof w.text === 'string' &&
      typeof w.start === 'number' &&
      typeof w.end === 'number' &&
      Number.isFinite(w.start) &&
      Number.isFinite(w.end) &&
      w.start >= 0 &&
      w.end >= w.start;
    if (!ok) {
      issues.push(
        audioError('OMNI_AUDIO_INVALID_GRAPH', 'A word is { text, start, end } with 0 <= start <= end seconds.', {
          path: `${path}[${i}]`,
        }),
      );
    }
  });
}
