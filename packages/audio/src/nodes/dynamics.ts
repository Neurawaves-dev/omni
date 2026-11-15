/** Dynamics processors: compressor, ducker and true-peak limiter. */
import type { Block } from '../buffer.ts';
import { BLOCK } from '../constants.ts';
import { Compressor, type CompressorSettings, Ducker, type DuckSettings } from '../dsp/dynamics.ts';
import { type LimiterOptions, TruePeakLimiter } from '../dsp/limiter.ts';
import type { BlockTime, Processor } from './processor.ts';

const ZERO = new Float32Array(BLOCK);

export class CompressorProcessor implements Processor {
  readonly latency = 0;
  readonly compressor: Compressor;
  readonly #scratchL = new Float32Array(BLOCK);
  readonly #scratchR = new Float32Array(BLOCK);

  constructor(settings: CompressorSettings) {
    this.compressor = new Compressor(settings);
  }

  process(_time: BlockTime, input: Block, side: Block | null, out: Block): void {
    out.copy(input);
    const detector = side ?? input;
    // The detector runs every block, so its state keeps moving through silence.
    const l = out.silent ? this.#scratchL.fill(0) : out.l;
    const r = out.silent ? this.#scratchR.fill(0) : out.r;
    this.compressor.process(l, r, detector.silent ? ZERO : detector.l, detector.silent ? ZERO : detector.r, BLOCK);
  }
}

export class DuckProcessor implements Processor {
  readonly latency = 0;
  readonly ducker: Ducker;

  constructor(settings: DuckSettings) {
    this.ducker = new Ducker(settings);
  }

  process(_time: BlockTime, input: Block, side: Block | null, out: Block): void {
    out.copy(input);
    const sl = side === null || side.silent ? ZERO : side.l;
    const sr = side === null || side.silent ? ZERO : side.r;
    if (out.silent) {
      // Keep the follower moving with the sidechain even when there is nothing to duck.
      for (let i = 0; i < BLOCK; i++) this.ducker.gain(sl[i] as number, sr[i] as number);
      return;
    }
    this.ducker.process(out.l, out.r, sl, sr, BLOCK);
  }
}

export class LimiterProcessor implements Processor {
  readonly latency = TruePeakLimiter.latency;
  readonly limiter: TruePeakLimiter;

  constructor(options: LimiterOptions) {
    this.limiter = new TruePeakLimiter(options);
  }

  process(_time: BlockTime, input: Block, _side: Block | null, out: Block): void {
    out.copy(input);
    if (out.silent) {
      out.l.fill(0);
      out.r.fill(0);
    }
    this.limiter.process(out.l, out.r, BLOCK);
    out.silent = false;
    out.detectSilence();
  }
}
