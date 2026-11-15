/** Time-based processors: convolution reverb and feedback delay. */
import type { Block } from '../buffer.ts';
import { BLOCK, SAMPLE_RATE } from '../constants.ts';
import { Convolver } from '../dsp/convolver.ts';
import { type DelaySettings, MAX_DELAY_SECONDS, StereoDelay } from '../dsp/delay.ts';
import type { ParamFn } from '../graph/params.ts';
import type { BlockTime, Processor } from './processor.ts';

export class ReverbProcessor implements Processor {
  readonly latency = 0;
  readonly #convolver: Convolver;
  readonly #mix: number;
  readonly #wetL = new Float32Array(BLOCK);
  readonly #wetR = new Float32Array(BLOCK);
  readonly #zero = new Float32Array(BLOCK);
  /** Samples since the last non-silent input; past the response length the output is silent. */
  #quiet: number;

  constructor(ir: { l: Float32Array; r: Float32Array }, mix: number) {
    this.#convolver = new Convolver(ir.l, ir.r);
    this.#mix = mix;
    this.#quiet = Number.POSITIVE_INFINITY;
  }

  process(_time: BlockTime, input: Block, _side: Block | null, out: Block): void {
    if (input.silent && this.#quiet > this.#convolver.length + 2 * BLOCK) {
      out.clear();
      return;
    }
    this.#quiet = input.silent ? this.#quiet + BLOCK : 0;
    const inL = input.silent ? this.#zero : input.l;
    const inR = input.silent ? this.#zero : input.r;
    this.#convolver.process(inL, inR, this.#wetL, this.#wetR);
    const wet = this.#mix;
    const dry = 1 - wet;
    for (let i = 0; i < BLOCK; i++) {
      out.l[i] = (inL[i] as number) * dry + (this.#wetL[i] as number) * wet;
      out.r[i] = (inR[i] as number) * dry + (this.#wetR[i] as number) * wet;
    }
    out.silent = false;
  }
}

export class DelayProcessor implements Processor {
  readonly latency = 0;
  readonly #delay: StereoDelay;
  readonly #time: ParamFn;
  readonly #times = new Float64Array(BLOCK);
  readonly #tail: number;
  #quiet = Number.POSITIVE_INFINITY;

  constructor(settings: DelaySettings, time: ParamFn) {
    this.#delay = new StereoDelay(settings);
    this.#time = time;
    // After this long without input the echoes are below -120 dB (or gone, without feedback).
    const longest = (time.constant ?? MAX_DELAY_SECONDS) * SAMPLE_RATE;
    const echoes = settings.feedback > 0 ? Math.ceil(Math.log(1e-6) / Math.log(settings.feedback)) + 1 : 1;
    this.#tail = Math.ceil(longest * Math.min(echoes, 64)) + 2 * BLOCK;
  }

  process(time: BlockTime, input: Block, _side: Block | null, out: Block): void {
    if (input.silent && this.#quiet > this.#tail) {
      out.clear();
      return;
    }
    this.#quiet = input.silent ? this.#quiet + BLOCK : 0;
    out.copy(input);
    if (out.silent) {
      out.l.fill(0);
      out.r.fill(0);
    }
    const fn = this.#time;
    const d0 = (fn.constant ?? fn.at(time.t0)) * SAMPLE_RATE;
    const d1 = (fn.constant ?? fn.at(time.t1)) * SAMPLE_RATE;
    const step = (d1 - d0) / BLOCK;
    for (let i = 0; i < BLOCK; i++) this.#times[i] = d0 + step * i;
    this.#delay.process(out.l, out.r, this.#times, BLOCK);
    out.silent = false;
    out.detectSilence();
  }
}
