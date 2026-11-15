/** What every node processor implements, and helpers for block gains and delays. */
import type { Block } from '../buffer.ts';
import { BLOCK } from '../constants.ts';
import type { ParamFn } from '../graph/params.ts';
import { panGains } from '../synth/voice.ts';

/** The span of one block in a node's own timeline (composition time minus the latency of its inputs). */
export type BlockTime = {
  /** Composition sample of the block's first frame (negative while latency fills). */
  start: number;
  /** Composition seconds at the block's first frame and one block later. */
  t0: number;
  t1: number;
};

export interface Processor {
  /** Samples this node delays its signal by. */
  readonly latency: number;
  /** Process one block: `input` is the sum of the inputs, `sidechain` the sidechain node's block. */
  process(time: BlockTime, input: Block, sidechain: Block | null, out: Block): void;
}

/** Multiply a block by a gain ramping linearly from g0 to g1 across it. */
export function rampGain(block: Block, g0: number, g1: number): void {
  if (block.silent || (g0 === 1 && g1 === 1)) return;
  if (g0 === 0 && g1 === 0) {
    block.clear();
    return;
  }
  const { l, r } = block;
  if (g0 === g1) {
    for (let i = 0; i < BLOCK; i++) {
      l[i] = (l[i] as number) * g0;
      r[i] = (r[i] as number) * g0;
    }
    return;
  }
  const step = (g1 - g0) / BLOCK;
  for (let i = 0; i < BLOCK; i++) {
    const g = g0 + step * i;
    l[i] = (l[i] as number) * g;
    r[i] = (r[i] as number) * g;
  }
}

/** Multiply a block's channels by gains ramping from (l0, r0) to (l1, r1). */
export function rampStereo(block: Block, l0: number, r0: number, l1: number, r1: number): void {
  if (block.silent || (l0 === 1 && r0 === 1 && l1 === 1 && r1 === 1)) return;
  const { l, r } = block;
  const sl = (l1 - l0) / BLOCK;
  const sr = (r1 - r0) / BLOCK;
  for (let i = 0; i < BLOCK; i++) {
    l[i] = (l[i] as number) * (l0 + sl * i);
    r[i] = (r[i] as number) * (r0 + sr * i);
  }
}

/** A dB parameter as a linear gain at the block edges. */
export function gainEdges(fn: ParamFn, time: BlockTime): [number, number] {
  const db = (v: number): number => (v <= -120 ? 0 : 10 ** (v / 20));
  if (fn.constant !== undefined) {
    const g = db(fn.constant);
    return [g, g];
  }
  return [db(fn.at(time.t0)), db(fn.at(time.t1))];
}

/** Apply gain (dB) and pan parameters to a block. */
export function applyGainPan(block: Block, gain: ParamFn, pan: ParamFn, time: BlockTime): void {
  if (block.silent) return;
  const [g0, g1] = gainEdges(gain, time);
  if (pan.constant === 0) {
    rampGain(block, g0, g1);
    return;
  }
  const p0 = pan.constant ?? pan.at(time.t0);
  const p1 = pan.constant ?? pan.at(time.t1);
  const [a0, b0] = panGains(p0);
  const [a1, b1] = panGains(p1);
  rampStereo(block, a0 * g0, b0 * g0, a1 * g1, b1 * g1);
}

/** Delays a stream of blocks by a whole number of samples (for latency compensation between branches). */
export class BlockDelay {
  readonly samples: number;
  readonly #l: Float32Array;
  readonly #r: Float32Array;
  #pos = 0;
  /** Samples since the last non-silent input; the output is silent once this reaches `samples`. */
  #quiet: number;

  constructor(samples: number) {
    this.samples = samples;
    this.#l = new Float32Array(samples);
    this.#r = new Float32Array(samples);
    this.#quiet = samples;
  }

  process(input: Block, out: Block): void {
    const n = this.samples;
    if (input.silent && this.#quiet >= n) {
      out.clear();
      return;
    }
    this.#quiet = input.silent ? this.#quiet + BLOCK : 0;
    const bl = this.#l;
    const br = this.#r;
    for (let i = 0; i < BLOCK; i++) {
      const xl = input.silent ? 0 : (input.l[i] as number);
      const xr = input.silent ? 0 : (input.r[i] as number);
      out.l[i] = bl[this.#pos] as number;
      out.r[i] = br[this.#pos] as number;
      bl[this.#pos] = xl;
      br[this.#pos] = xr;
      this.#pos = this.#pos + 1 === n ? 0 : this.#pos + 1;
    }
    out.silent = false;
    out.detectSilence();
  }
}
