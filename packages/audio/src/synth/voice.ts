/**
 * Rendering one trigger of a recipe: each layer runs its source through its
 * filter and envelope, and adds into a stereo block. A voice renders sample
 * ranges of any block, so where blocks fall never changes the result.
 */
import type { Rng } from '@omni/core';
import { dbToGain, SAMPLE_RATE } from '../constants.ts';
import { Svf } from '../dsp/svf.ts';
import { Curve, Envelope } from './envelope.ts';
import { Noise } from './noise.ts';
import { Oscillator } from './oscillator.ts';
import type { SynthLayer, SynthRecipe } from './recipe.ts';

/** Constant-power pan with 0 dB at the center: [left, right] gains for p in [-1, 1]. */
export function panGains(p: number): [number, number] {
  const x = ((Math.min(1, Math.max(-1, p)) + 1) * Math.PI) / 4;
  return [Math.SQRT2 * Math.cos(x), Math.SQRT2 * Math.sin(x)];
}

/** One sound to play: a recipe at a time, transposed and scaled. */
export type Trigger = {
  /** Absolute start, in samples. */
  start: number;
  recipe: SynthRecipe;
  /** Frequency multiplier from the note and pitch shift. */
  ratio: number;
  /** Linear amplitude: velocity times the trigger's gain. */
  amplitude: number;
  /** Seconds the gate stays open. */
  gate: number;
  /** Random stream for layer `layer` (noise). */
  stream: (layer: number) => Rng;
};

const DEFAULT_ENV = { attack: 0.002, decay: 0, sustain: 1, release: 0.01, curve: 'linear' as const };
/** Samples between control points: envelopes, curves and filter cutoffs update every 8 samples (0.17 ms). */
export const CONTROL = 8;

/** Absolute sample after the last one a trigger writes, without building its voice. */
export function triggerEnd(trigger: Trigger): number {
  let end = trigger.start;
  for (const layer of trigger.recipe.layers) {
    const env = new Envelope(layer.env ?? DEFAULT_ENV, trigger.gate);
    const offset = Math.round((layer.delay ?? 0) * SAMPLE_RATE);
    end = Math.max(end, trigger.start + offset + Math.ceil(env.length * SAMPLE_RATE));
  }
  return end;
}

class LayerVoice {
  readonly offset: number;
  readonly length: number;
  readonly #env: Envelope;
  readonly #gl: number;
  readonly #gr: number;
  readonly #kind: 'osc' | 'noise' | 'fm';
  readonly #osc: Oscillator | undefined;
  readonly #noise: Noise | undefined;
  readonly #freq: Curve | undefined;
  readonly #index: Curve | undefined;
  readonly #fmRatio: number;
  readonly #tune: number;
  readonly #filter: Svf | undefined;
  readonly #cutoff: Curve | undefined;
  readonly #q: number;
  #carrier = 0;
  #modulator = 0;
  readonly #scratch = new Float64Array(CONTROL);

  constructor(layer: SynthLayer, trigger: Trigger, index: number) {
    const recipe = trigger.recipe;
    this.offset = Math.round((layer.delay ?? 0) * SAMPLE_RATE);
    this.#env = new Envelope(layer.env ?? DEFAULT_ENV, trigger.gate);
    this.length = Math.ceil(this.#env.length * SAMPLE_RATE);
    const amp = trigger.amplitude * dbToGain((recipe.gain ?? 0) + (layer.gain ?? 0));
    const [gl, gr] = panGains(layer.pan ?? 0);
    this.#gl = gl * amp;
    this.#gr = gr * amp;
    const source = layer.source;
    this.#kind = source.type;
    this.#fmRatio = source.type === 'fm' ? source.ratio : 1;
    this.#tune = source.type === 'osc' ? trigger.ratio * 2 ** ((source.detune ?? 0) / 1200) : trigger.ratio;
    if (source.type === 'osc') {
      this.#osc = new Oscillator(source.wave, source.phase ?? 0, source.width ?? 0.5);
      this.#freq = new Curve(source.freq, this.#tune);
    } else if (source.type === 'fm') {
      this.#freq = new Curve(source.freq, this.#tune);
      this.#index = new Curve(source.index);
    } else {
      this.#noise = new Noise(source.color, trigger.stream(index));
    }
    if (layer.filter !== undefined) {
      const f = layer.filter;
      this.#filter = new Svf(f.type);
      this.#cutoff = new Curve(f.cutoff, trigger.ratio ** (f.keytrack ?? 0));
      this.#q = f.q ?? Math.SQRT1_2;
      if (this.#cutoff.constant !== undefined) this.#filter.set(this.#cutoff.constant, this.#q, SAMPLE_RATE);
    } else {
      this.#q = Math.SQRT1_2;
    }
  }

  /**
   * Add samples s0..s1 (counted from this layer's start) into l and r at index
   * `at`. Envelopes, curves and filter coefficients are evaluated in closed
   * form on a grid of CONTROL samples from the layer's start and ramped
   * linearly between grid points, so any split of the range gives the same
   * samples.
   */
  render(l: Float32Array, r: Float32Array, at: number, s0: number, s1: number): void {
    const env = this.#env;
    const gl = this.#gl;
    const gr = this.#gr;
    const filter = this.#filter;
    const cutoff = this.#cutoff;
    const sweep = filter !== undefined && cutoff !== undefined && cutoff.constant === undefined;
    const freq = this.#freq;
    const fixedFreq = freq?.constant;
    const index = this.#index;
    const kind = this.#kind;
    let s = s0;
    let i = at;
    while (s < s1) {
      const c0 = Math.floor(s / CONTROL) * CONTROL;
      const end = Math.min(s1, c0 + CONTROL);
      const t0 = c0 / SAMPLE_RATE;
      const t1 = (c0 + CONTROL) / SAMPLE_RATE;
      const e0 = env.at(t0);
      const de = (env.at(t1) - e0) / CONTROL;
      let f0 = 0;
      let df = 0;
      if (freq !== undefined) {
        f0 = fixedFreq ?? freq.at(t0);
        df = fixedFreq === undefined ? (freq.at(t1) - f0) / CONTROL : 0;
      }
      let d0 = 0;
      let dd = 0;
      if (index !== undefined) {
        d0 = index.at(t0);
        dd = (index.at(t1) - d0) / CONTROL;
      }
      if (sweep) filter.set((cutoff as Curve).at(t0), this.#q, SAMPLE_RATE);
      const count = end - s;
      const first = s - c0;
      const src = this.#scratch;
      if (kind === 'osc') {
        (this.#osc as Oscillator).render(src, count, f0, df, first, SAMPLE_RATE);
      } else if (kind === 'noise') {
        const noise = this.#noise as Noise;
        for (let j = 0; j < count; j++) src[j] = noise.next();
      } else {
        for (let j = 0; j < count; j++) {
          const k = first + j;
          const f = f0 + df * k;
          src[j] = Math.sin(2 * Math.PI * this.#carrier + (d0 + dd * k) * Math.sin(2 * Math.PI * this.#modulator));
          let c = this.#carrier + f / SAMPLE_RATE;
          c -= Math.floor(c);
          this.#carrier = c;
          let m = this.#modulator + (f * this.#fmRatio) / SAMPLE_RATE;
          m -= Math.floor(m);
          this.#modulator = m;
        }
      }
      for (let j = 0; j < count; j++, s++, i++) {
        let x = src[j] as number;
        if (filter !== undefined) x = filter.process(x);
        x *= e0 + de * (first + j);
        l[i] = (l[i] as number) + x * gl;
        r[i] = (r[i] as number) + x * gr;
      }
    }
  }
}

/** A playing trigger: its layers, each with its own offset and length. */
export class SynthVoice {
  readonly start: number;
  /** Absolute sample after the last one this voice writes. */
  readonly end: number;
  readonly #layers: LayerVoice[];

  constructor(trigger: Trigger) {
    this.start = trigger.start;
    this.#layers = trigger.recipe.layers.map((layer, i) => new LayerVoice(layer, trigger, i));
    let end = this.start;
    for (const layer of this.#layers) end = Math.max(end, this.start + layer.offset + layer.length);
    this.end = end;
  }

  /** Add this voice's samples for the block starting at absolute sample `blockStart` (length n). */
  render(l: Float32Array, r: Float32Array, blockStart: number, n: number): void {
    for (const layer of this.#layers) {
      const layerStart = this.start + layer.offset;
      const from = Math.max(blockStart, layerStart);
      const to = Math.min(blockStart + n, layerStart + layer.length);
      if (from >= to) continue;
      layer.render(l, r, from - blockStart, from - layerStart, to - layerStart);
    }
  }
}

/** Render a recipe on its own into a stereo buffer (for previews, analysis and tests). */
export function renderRecipe(
  recipe: SynthRecipe,
  options: { ratio?: number; amplitude?: number; gate?: number; stream: (layer: number) => Rng },
): { l: Float32Array; r: Float32Array } {
  const voice = new SynthVoice({
    start: 0,
    recipe,
    ratio: options.ratio ?? 1,
    amplitude: options.amplitude ?? 1,
    gate: options.gate ?? recipe.duration,
    stream: options.stream,
  });
  const l = new Float32Array(voice.end);
  const r = new Float32Array(voice.end);
  voice.render(l, r, 0, voice.end);
  return { l, r };
}
