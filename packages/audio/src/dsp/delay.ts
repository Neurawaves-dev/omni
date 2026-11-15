/**
 * A stereo feedback delay with a fractional, automatable time (linear
 * interpolation), a one-pole low-pass in the feedback path, and optional
 * ping-pong (each echo crosses to the other channel).
 */
import { flush, SAMPLE_RATE } from '../constants.ts';

export const MAX_DELAY_SECONDS = 4;

export type DelaySettings = { feedback: number; mix: number; damping: number; pingPong: boolean };

export class StereoDelay {
  readonly s: DelaySettings;
  readonly #size: number;
  readonly #l: Float32Array;
  readonly #r: Float32Array;
  readonly #damp: number;
  #write = 0;
  #lpL = 0;
  #lpR = 0;

  constructor(settings: DelaySettings) {
    this.s = settings;
    this.#size = Math.ceil(MAX_DELAY_SECONDS * SAMPLE_RATE) + 4;
    this.#l = new Float32Array(this.#size);
    this.#r = new Float32Array(this.#size);
    this.#damp = Math.exp((-2 * Math.PI * Math.min(settings.damping, SAMPLE_RATE * 0.49)) / SAMPLE_RATE);
  }

  #read(buffer: Float32Array, delay: number): number {
    const size = this.#size;
    let pos = this.#write - delay;
    if (pos < 0) pos += size;
    let i = Math.floor(pos);
    const frac = pos - i;
    // Adding the size can round up to exactly `size` when the delay is a hair above the write index.
    if (i >= size) i -= size;
    const j = i + 1 === size ? 0 : i + 1;
    const a = buffer[i] as number;
    const b = buffer[j] as number;
    return a + (b - a) * frac;
  }

  /**
   * Process l and r in place. `times` holds the delay time in samples for each
   * sample (at least 1).
   */
  process(l: Float32Array, r: Float32Array, times: Float64Array, length: number): void {
    const { feedback, mix, pingPong } = this.s;
    const damp = this.#damp;
    const dry = 1 - mix;
    for (let i = 0; i < length; i++) {
      const d = Math.min(Math.max(times[i] as number, 1), this.#size - 2);
      const el = this.#read(this.#l, d);
      const er = this.#read(this.#r, d);
      this.#lpL = flush(el + damp * (this.#lpL - el));
      this.#lpR = flush(er + damp * (this.#lpR - er));
      const xl = l[i] as number;
      const xr = r[i] as number;
      if (pingPong) {
        // The input enters the left line; echoes alternate sides.
        this.#l[this.#write] = (xl + xr) * 0.5 + this.#lpR * feedback;
        this.#r[this.#write] = this.#lpL * feedback;
      } else {
        this.#l[this.#write] = xl + this.#lpL * feedback;
        this.#r[this.#write] = xr + this.#lpR * feedback;
      }
      this.#write = this.#write + 1 === this.#size ? 0 : this.#write + 1;
      l[i] = xl * dry + el * mix;
      r[i] = xr * dry + er * mix;
    }
  }

  reset(): void {
    this.#l.fill(0);
    this.#r.fill(0);
    this.#write = 0;
    this.#lpL = 0;
    this.#lpR = 0;
  }
}
