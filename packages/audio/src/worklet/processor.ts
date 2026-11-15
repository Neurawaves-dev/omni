/**
 * The AudioWorklet processor: the same MixEngine the offline mixer runs,
 * fed one 128-frame render quantum per process() call. Build its options on
 * the main thread with `workletOptions` (pass the offline mix's
 * masterGainDb so loudness normalization matches), then:
 *
 *   await ctx.audioWorklet.addModule(urlOf('@omni/audio/worklet'));
 *   new AudioWorkletNode(ctx, PROCESSOR_NAME, { numberOfInputs: 0, outputChannelCount: [2], processorOptions });
 *
 * The AudioContext must run at 48 kHz. Messages in: { type: 'seek', frame }
 * (exact: the engine is rebuilt and runs silently up to the frame). Messages
 * out: { type: 'ended', frame } once the mix is over.
 */
import type { Anchor, Composition } from '@omni/core';
import type { AudioData } from '../buffer.ts';
import { BLOCK, SAMPLE_RATE } from '../constants.ts';
import { audioError } from '../errors.ts';
import { type CompiledGraph, compileGraph } from '../graph/compile.ts';
import type { DriverSamples } from '../graph/params.ts';
import type { AudioGraph } from '../graph/types.ts';
import { MixEngine } from '../mix/engine.ts';
import { compositionSeconds } from '../mix/mix.ts';

export const PROCESSOR_NAME = 'omni-mix';

/** Everything the processor needs; structured-cloneable (plain JSON plus Float32Arrays). */
export type WorkletOptions = {
  graph: AudioGraph;
  duration: number;
  anchors: Record<string, Anchor>;
  seed: number;
  assets: Record<string, AudioData>;
  /** The master gain the offline mix settled on (MixReport.masterGainDb), including normalization. */
  masterGainDb: number;
  drivers?: Record<string, DriverSamples>;
};

/** Worklet options for a composition: its graph, anchors and seed, the decoded assets and the master gain. */
export function workletOptions(
  ir: Composition,
  assets: Record<string, AudioData>,
  mix: { masterGainDb: number },
): WorkletOptions {
  return {
    graph: ir.audio as unknown as AudioGraph,
    duration: compositionSeconds(ir),
    anchors: { ...ir.anchors },
    seed: ir.seed,
    assets,
    masterGainDb: mix.masterGainDb,
  };
}

/** The parts of the AudioWorkletGlobalScope the processor uses. */
export type MessagePortLike = {
  postMessage(message: unknown): void;
  onmessage: ((event: { data: unknown }) => void) | null;
};
export type ProcessorBase = new (options?: unknown) => { readonly port: MessagePortLike };
export type ProcessorOptions = { processorOptions?: unknown };
export type ProcessorClass = new (
  options: ProcessorOptions,
) => {
  readonly port: MessagePortLike;
  process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean;
};

function compile(o: WorkletOptions): CompiledGraph {
  return compileGraph(o.graph, {
    duration: o.duration,
    anchors: o.anchors,
    seed: o.seed,
    assets: o.assets,
    ...(o.drivers === undefined ? {} : { drivers: o.drivers }),
  });
}

/** Build the processor class on a scope's AudioWorkletProcessor, for a context at `sampleRate`. */
export function createMixProcessorClass(Base: ProcessorBase, sampleRate: number): ProcessorClass {
  return class OmniMixProcessor extends Base {
    readonly #options: WorkletOptions;
    #compiled: CompiledGraph;
    #engine: MixEngine;
    #ended = false;

    constructor(options: ProcessorOptions) {
      super(options);
      if (sampleRate !== SAMPLE_RATE) {
        throw audioError(
          'OMNI_AUDIO_SAMPLE_RATE',
          `The AudioContext runs at ${sampleRate} Hz; Omni mixes at ${SAMPLE_RATE} Hz.`,
        );
      }
      this.#options = options.processorOptions as WorkletOptions;
      this.#compiled = compile(this.#options);
      this.#engine = new MixEngine(this.#compiled, this.#options.masterGainDb);
      this.port.onmessage = (event) => this.#message(event.data);
    }

    #message(data: unknown): void {
      const m = data as { type?: unknown; frame?: unknown };
      if (m?.type === 'seek' && typeof m.frame === 'number' && m.frame >= 0) {
        // Exact seek: rebuild, then run silently to the block that holds the frame.
        this.#compiled = compile(this.#options);
        this.#engine = new MixEngine(this.#compiled, this.#options.masterGainDb);
        const blocks = Math.floor(m.frame / BLOCK);
        const l = new Float32Array(BLOCK);
        const r = new Float32Array(BLOCK);
        for (let b = 0; b < blocks; b++) this.#engine.process(l, r);
        this.#ended = false;
      }
    }

    process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
      const out = outputs[0];
      const l = out?.[0];
      if (out === undefined || l === undefined) return true;
      const r = out[1];
      const engine = this.#engine;
      if (engine.position >= this.#compiled.frames) {
        l.fill(0);
        r?.fill(0);
        if (!this.#ended) {
          this.#ended = true;
          this.port.postMessage({ type: 'ended', frame: engine.position });
        }
        return true;
      }
      if (r !== undefined) {
        engine.process(l, r);
      } else {
        // A mono output gets the average of both channels.
        const right = new Float32Array(BLOCK);
        engine.process(l, right);
        for (let i = 0; i < BLOCK; i++) l[i] = ((l[i] as number) + (right[i] as number)) / 2;
      }
      // Frames past the end of the mix in the last quantum are silent, as in the offline mix.
      const over = engine.position - this.#compiled.frames;
      if (over > 0) {
        l.fill(0, BLOCK - over);
        r?.fill(0, BLOCK - over);
      }
      return true;
    }
  };
}
