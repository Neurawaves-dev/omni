/**
 * The block engine. GraphEngine runs every node once per 128-sample block,
 * dependencies first. MasterStage applies the master gain and the true-peak
 * limiter sample by sample. MixEngine joins them and drops the samples the
 * graph's and the limiter's latency put in front, so its output lines up
 * with composition time. The offline mixer and the AudioWorklet processor
 * both run these classes, block for block, so they produce the same bits.
 */
import { Block } from '../buffer.ts';
import { BLOCK, SAMPLE_RATE } from '../constants.ts';
import { TruePeakLimiter } from '../dsp/limiter.ts';
import type { CompiledGraph, CompiledNode } from '../graph/compile.ts';
import type { BlockTime } from '../nodes/processor.ts';

export class GraphEngine {
  readonly graph: CompiledGraph;
  readonly #outputs: Block[];
  readonly #input = new Block();
  readonly #side = new Block();
  readonly #scratch = new Block();
  readonly #time: BlockTime = { start: 0, t0: 0, t1: 0 };
  /** Index of the next block. */
  block = 0;

  constructor(graph: CompiledGraph) {
    this.graph = graph;
    this.#outputs = graph.nodes.map(() => new Block());
  }

  /** Samples the output node lags composition time by. */
  get latency(): number {
    return this.graph.latency;
  }

  /** Run every node for the next block; returns the output node's block (valid until the next call). */
  next(): Block {
    const start = this.block * BLOCK;
    const nodes = this.graph.nodes;
    const outputs = this.#outputs;
    const input = this.#input;
    const side = this.#side;
    const scratch = this.#scratch;
    const time = this.#time;
    for (let n = 0; n < nodes.length; n++) {
      const node = nodes[n] as CompiledNode;
      input.clear();
      for (const link of node.inputs) {
        const source = outputs[link.index] as Block;
        if (link.delay === null) input.add(source);
        else {
          link.delay.process(source, scratch);
          input.add(scratch);
        }
      }
      let sidechain: Block | null = null;
      if (node.sidechain !== null) {
        const source = outputs[node.sidechain.index] as Block;
        if (node.sidechain.delay === null) sidechain = source;
        else {
          node.sidechain.delay.process(source, side);
          sidechain = side;
        }
      }
      const at = start - node.offset;
      time.start = at;
      time.t0 = at / SAMPLE_RATE;
      time.t1 = (at + BLOCK) / SAMPLE_RATE;
      node.processor.process(time, input, sidechain, outputs[n] as Block);
    }
    this.block++;
    return outputs[this.graph.output] as Block;
  }
}

/** The master gain and limiter, applied in place. Per sample, so any chunking gives the same result. */
export class MasterStage {
  readonly gain: number;
  readonly limiter: TruePeakLimiter | null;

  constructor(gainDb: number, limiter: { ceiling: number; release: number } | null) {
    this.gain = gainDb <= -120 ? 0 : 10 ** (gainDb / 20);
    this.limiter = limiter === null ? null : new TruePeakLimiter(limiter);
  }

  get latency(): number {
    return this.limiter === null ? 0 : TruePeakLimiter.latency;
  }

  process(l: Float32Array, r: Float32Array, length: number): void {
    const g = this.gain;
    if (g !== 1) {
      for (let i = 0; i < length; i++) {
        l[i] = (l[i] as number) * g;
        r[i] = (r[i] as number) * g;
      }
    }
    this.limiter?.process(l, r, length);
  }
}

/** Graph plus master, aligned to composition time: each call yields the next 128 frames of the mix. */
export class MixEngine {
  readonly graph: GraphEngine;
  readonly master: MasterStage;
  /** Samples dropped at the start: graph latency plus limiter latency. */
  readonly latency: number;
  readonly #queueL = new Float32Array(BLOCK * 2);
  readonly #queueR = new Float32Array(BLOCK * 2);
  readonly #blockL = new Float32Array(BLOCK);
  readonly #blockR = new Float32Array(BLOCK);
  #queued = 0;
  #skip: number;
  /** Frames produced so far. */
  position = 0;

  constructor(compiled: CompiledGraph, masterGainDb: number) {
    this.graph = new GraphEngine(compiled);
    this.master = new MasterStage(masterGainDb, compiled.master.limiter);
    this.latency = compiled.latency + this.master.latency;
    this.#skip = this.latency;
  }

  /** Write the next 128 frames into l and r. */
  process(l: Float32Array, r: Float32Array): void {
    while (this.#queued < BLOCK) {
      const block = this.graph.next();
      const bl = this.#blockL;
      const br = this.#blockR;
      if (block.silent) {
        bl.fill(0);
        br.fill(0);
      } else {
        bl.set(block.l);
        br.set(block.r);
      }
      this.master.process(bl, br, BLOCK);
      const drop = Math.min(this.#skip, BLOCK);
      this.#skip -= drop;
      const keep = BLOCK - drop;
      this.#queueL.set(bl.subarray(drop), this.#queued);
      this.#queueR.set(br.subarray(drop), this.#queued);
      this.#queued += keep;
    }
    l.set(this.#queueL.subarray(0, BLOCK));
    r.set(this.#queueR.subarray(0, BLOCK));
    this.#queueL.copyWithin(0, BLOCK, this.#queued);
    this.#queueR.copyWithin(0, BLOCK, this.#queued);
    this.#queued -= BLOCK;
    this.position += BLOCK;
  }
}
