/** Stateless and filter processors: bus, gain, pan, fade and EQ. */
import type { Block } from '../buffer.ts';
import { BLOCK, SAMPLE_RATE } from '../constants.ts';
import { Biquad, type BiquadType, biquadCoefficients, defaultQ } from '../dsp/biquad.ts';
import type { ParamFn } from '../graph/params.ts';
import type { FadeCurve } from '../graph/types.ts';
import { applyGainPan, type BlockTime, type Processor } from './processor.ts';

/** Sums inputs; applies gain (dB) and pan. Also serves gain and pan nodes. */
export class BusProcessor implements Processor {
  readonly latency = 0;
  readonly #gain: ParamFn;
  readonly #pan: ParamFn;

  constructor(gain: ParamFn, pan: ParamFn) {
    this.#gain = gain;
    this.#pan = pan;
  }

  process(time: BlockTime, input: Block, _side: Block | null, out: Block): void {
    out.copy(input);
    applyGainPan(out, this.#gain, this.#pan, time);
  }
}

/** A fade's gain for progress u in [0, 1] (0 = silent, 1 = full). */
export function fadeShape(curve: FadeCurve, u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  switch (curve) {
    case 'linear':
      return u;
    case 'equal-power':
      return Math.sin((u * Math.PI) / 2);
    case 'exponential':
      return (10 ** (-3 * (1 - u)) - 0.001) / 0.999;
    case 's-curve':
      return u * u * (3 - 2 * u);
  }
}

export type FadeSettings = {
  in?: { start: number; duration: number; curve: FadeCurve };
  out?: { start: number; duration: number; curve: FadeCurve };
};

export class FadeProcessor implements Processor {
  readonly latency = 0;
  readonly s: FadeSettings;

  constructor(settings: FadeSettings) {
    this.s = settings;
  }

  /** Gain at composition time t. */
  gainAt(t: number): number {
    let g = 1;
    const fin = this.s.in;
    if (fin !== undefined)
      g *= fin.duration === 0 ? (t >= fin.start ? 1 : 0) : fadeShape(fin.curve, (t - fin.start) / fin.duration);
    const fout = this.s.out;
    if (fout !== undefined) {
      g *=
        fout.duration === 0 ? (t >= fout.start ? 0 : 1) : fadeShape(fout.curve, 1 - (t - fout.start) / fout.duration);
    }
    return g;
  }

  process(time: BlockTime, input: Block, _side: Block | null, out: Block): void {
    out.copy(input);
    if (out.silent) return;
    const g0 = this.gainAt(time.t0);
    const g1 = this.gainAt(time.t1);
    if (g0 === 1 && g1 === 1) return;
    if (g0 === 0 && g1 === 0) {
      out.clear();
      return;
    }
    const { l, r } = out;
    for (let i = 0; i < BLOCK; i++) {
      const g = this.gainAt((time.start + i) / SAMPLE_RATE);
      l[i] = (l[i] as number) * g;
      r[i] = (r[i] as number) * g;
    }
  }
}

export type EqBandSettings = { type: BiquadType; frequency: ParamFn; q: ParamFn; gain: ParamFn };

export class EqProcessor implements Processor {
  readonly latency = 0;
  readonly #bands: { s: EqBandSettings; filter: Biquad; fixed: boolean }[];

  constructor(bands: EqBandSettings[]) {
    this.#bands = bands.map((s) => {
      const filter = new Biquad();
      const fixed = s.frequency.constant !== undefined && s.q.constant !== undefined && s.gain.constant !== undefined;
      if (fixed) {
        filter.set(
          biquadCoefficients(s.type, s.frequency.constant as number, s.q.constant as number, s.gain.constant as number),
        );
      }
      return { s, filter, fixed };
    });
  }

  process(time: BlockTime, input: Block, _side: Block | null, out: Block): void {
    if (input.silent && this.#bands.every((b) => b.filter.quiet)) {
      out.clear();
      return;
    }
    out.copy(input);
    if (out.silent) {
      out.l.fill(0);
      out.r.fill(0);
      out.silent = false;
    }
    for (const band of this.#bands) {
      if (!band.fixed) {
        // Coefficients follow automation at the block's midpoint.
        const t = (time.t0 + time.t1) / 2;
        band.filter.set(biquadCoefficients(band.s.type, band.s.frequency.at(t), band.s.q.at(t), band.s.gain.at(t)));
      }
      band.filter.process(out.l, out.r, BLOCK);
    }
    out.detectSilence();
  }
}

export { defaultQ };
