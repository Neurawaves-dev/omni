/**
 * Offline mixing: render the whole graph, then the master stage. With a
 * loudness target the master gain is found by measuring the mix and
 * correcting until the limited result is within 0.05 LU (at most 8 passes
 * over the master stage; the graph renders once). The final pass uses the
 * same block sequence as MixEngine, so a worklet given `masterGainDb`
 * reproduces the result bit for bit.
 */
import type { Composition } from '@omni/core';
import { type AudioData, silence } from '../buffer.ts';
import { BLOCK, SAMPLE_RATE } from '../constants.ts';
import { TruePeakLimiter } from '../dsp/limiter.ts';
import { type CompiledGraph, type CompileOptions, compileGraph } from '../graph/compile.ts';
import type { AudioGraph } from '../graph/types.ts';
import { isEmptyAudio } from '../graph/validate.ts';
import { integratedLoudness, type LoudnessReport, measureLoudness } from '../loudness/meter.ts';
import { GraphEngine, MasterStage } from './engine.ts';

export type MixOptions = CompileOptions & {
  /** Apply the master stage (gain, normalization, limiter). Default true. */
  master?: boolean;
  /** Measure loudness and true peak of the result. Default true. */
  measure?: boolean;
};

export type NormalizationReport = {
  target: number;
  platform: string | null;
  /** Integrated loudness before normalization (with master.gain), LUFS. */
  before: number;
  /** Integrated loudness after the last pass, LUFS. */
  after: number;
  /** dB of gain normalization added. */
  gainDb: number;
  /** Master-stage passes run. */
  passes: number;
  /** True when the result is within 0.5 LU of the target. */
  reached: boolean;
};

export type MixReport = {
  audio: AudioData;
  frames: number;
  sampleRate: number;
  /** Samples of latency the mixer compensated (graph plus limiter). */
  latency: number;
  /** Total gain of the master stage in dB: master.gain plus normalization. Give it to a worklet to match this mix. */
  masterGainDb: number;
  normalization: NormalizationReport | null;
  limiter: { ceiling: number; minGainDb: number } | null;
  loudness: LoudnessReport | null;
  warnings: string[];
};

/** Run the graph for every block the mix and its latency need; returns the output node's stream. */
function renderStream(compiled: CompiledGraph, samples: number): { l: Float32Array; r: Float32Array } {
  const blocks = Math.ceil(samples / BLOCK);
  const l = new Float32Array(blocks * BLOCK);
  const r = new Float32Array(blocks * BLOCK);
  const engine = new GraphEngine(compiled);
  for (let b = 0; b < blocks; b++) {
    const block = engine.next();
    if (!block.silent) {
      l.set(block.l, b * BLOCK);
      r.set(block.r, b * BLOCK);
    }
  }
  return { l, r };
}

/** The master stage over a stream, in 128-sample chunks, dropping `skip` samples and keeping `frames`. */
function runMaster(
  stream: { l: Float32Array; r: Float32Array },
  compiled: CompiledGraph,
  gainDb: number,
  out: { l: Float32Array; r: Float32Array },
): MasterStage {
  const stage = new MasterStage(gainDb, compiled.master.limiter);
  const skip = compiled.latency + stage.latency;
  const frames = out.l.length;
  const bl = new Float32Array(BLOCK);
  const br = new Float32Array(BLOCK);
  const blocks = Math.ceil((frames + skip) / BLOCK);
  for (let b = 0; b < blocks; b++) {
    bl.set(stream.l.subarray(b * BLOCK, (b + 1) * BLOCK));
    br.set(stream.r.subarray(b * BLOCK, (b + 1) * BLOCK));
    stage.process(bl, br, BLOCK);
    const first = b * BLOCK - skip;
    for (let i = 0; i < BLOCK; i++) {
      const j = first + i;
      if (j >= 0 && j < frames) {
        out.l[j] = bl[i] as number;
        out.r[j] = br[i] as number;
      }
    }
  }
  return stage;
}

/** Mix an audio graph offline to stereo 48 kHz audio. Pure: no clock, no unseeded randomness. */
export function mix(graph: AudioGraph, options: MixOptions): MixReport {
  const compiled = compileGraph(graph, options);
  const frames = compiled.frames;
  const warnings: string[] = [];
  const useMaster = options.master !== false;
  const limiterLatency = useMaster && compiled.master.limiter !== null ? TruePeakLimiter.latency : 0;
  const stream = renderStream(compiled, frames + compiled.latency + limiterLatency + BLOCK);
  const out = { l: new Float32Array(frames), r: new Float32Array(frames) };
  if (!useMaster) {
    out.l.set(stream.l.subarray(compiled.latency, compiled.latency + frames));
    out.r.set(stream.r.subarray(compiled.latency, compiled.latency + frames));
    const audio = { sampleRate: SAMPLE_RATE, channels: [out.l, out.r] };
    return {
      audio,
      frames,
      sampleRate: SAMPLE_RATE,
      latency: compiled.latency,
      masterGainDb: 0,
      normalization: null,
      limiter: null,
      loudness: options.measure === false ? null : measureLoudness(audio),
      warnings,
    };
  }
  const plan = compiled.master;
  let gainDb = plan.gainDb;
  let normalization: NormalizationReport | null = null;
  let stage: MasterStage;
  if (plan.normalize !== null) {
    const target = plan.normalize.target;
    // Loudness before normalization: the output node with master.gain, no limiter.
    const g = 10 ** (plan.gainDb / 20);
    const pre = {
      sampleRate: SAMPLE_RATE,
      channels: [
        stream.l.slice(compiled.latency, compiled.latency + frames).map((v) => v * g),
        stream.r.slice(compiled.latency, compiled.latency + frames).map((v) => v * g),
      ],
    };
    const before = integratedLoudness(pre);
    if (!Number.isFinite(before)) {
      warnings.push('The mix is silent (below the -70 LUFS gate), so it was not normalized.');
      stage = runMaster(stream, compiled, gainDb, out);
      normalization = {
        target,
        platform: plan.normalize.platform,
        before,
        after: before,
        gainDb: 0,
        passes: 1,
        reached: false,
      };
    } else {
      gainDb += target - before;
      let after = before;
      let passes = 0;
      stage = runMaster(stream, compiled, gainDb, out);
      for (;;) {
        passes++;
        after = integratedLoudness({ sampleRate: SAMPLE_RATE, channels: [out.l, out.r] });
        if (Math.abs(after - target) <= 0.05 || passes >= 8 || !Number.isFinite(after)) break;
        gainDb += target - after;
        out.l.fill(0);
        out.r.fill(0);
        stage = runMaster(stream, compiled, gainDb, out);
      }
      const reached = Math.abs(after - target) <= 0.5;
      if (!reached) {
        warnings.push(
          `Normalization reached ${after.toFixed(2)} LUFS, not ${target} LUFS: the limiter holds the mix down. Lower the target or the mix's peaks.`,
        );
      }
      normalization = {
        target,
        platform: plan.normalize.platform,
        before,
        after,
        gainDb: gainDb - plan.gainDb,
        passes,
        reached,
      };
    }
  } else {
    stage = runMaster(stream, compiled, gainDb, out);
  }
  const audio = { sampleRate: SAMPLE_RATE, channels: [out.l, out.r] };
  return {
    audio,
    frames,
    sampleRate: SAMPLE_RATE,
    latency: compiled.latency + stage.latency,
    masterGainDb: gainDb,
    normalization,
    limiter:
      stage.limiter === null
        ? null
        : { ceiling: stage.limiter.ceiling, minGainDb: 20 * Math.log10(stage.limiter.minGain) },
    loudness: options.measure === false ? null : measureLoudness(audio),
    warnings,
  };
}

/** Seconds of a composition. */
export function compositionSeconds(ir: Pick<Composition, 'durationFrames' | 'fps'>): number {
  return (ir.durationFrames * ir.fps.den) / ir.fps.num;
}

export type CompositionMixOptions = Omit<MixOptions, 'duration' | 'anchors' | 'seed'>;

/** Mix a composition's audio graph over the composition's duration, with its anchors and seed. */
export function mixComposition(ir: Composition, options: CompositionMixOptions = {}): MixReport {
  const duration = compositionSeconds(ir);
  if (isEmptyAudio(ir.audio)) {
    const frames = Math.round(duration * SAMPLE_RATE);
    return {
      audio: silence(2, frames, SAMPLE_RATE),
      frames,
      sampleRate: SAMPLE_RATE,
      latency: 0,
      masterGainDb: 0,
      normalization: null,
      limiter: null,
      loudness: null,
      warnings: ['The composition has no audio graph.'],
    };
  }
  return mix(ir.audio as unknown as AudioGraph, { ...options, duration, anchors: ir.anchors, seed: ir.seed });
}
