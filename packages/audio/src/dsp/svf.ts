/**
 * A state variable filter in the topology-preserving (trapezoidal) form
 * described by Zavalishin and Simper. It stays stable while its cutoff moves
 * every few samples, which the synth's filter sweeps need.
 */
import { flush } from '../constants.ts';

export const SVF_TYPES = ['lowpass', 'highpass', 'bandpass', 'notch'] as const;
export type SvfType = (typeof SVF_TYPES)[number];

export class Svf {
  readonly type: SvfType;
  #ic1 = 0;
  #ic2 = 0;
  #a1 = 1;
  #a2 = 0;
  #a3 = 0;
  #k = 1;

  constructor(type: SvfType) {
    this.type = type;
  }

  /** Set the cutoff in Hz (clamped below Nyquist) and the resonance Q. */
  set(cutoff: number, q: number, rate: number): void {
    const f = Math.min(Math.max(cutoff, 10), rate * 0.49);
    const g = Math.tan((Math.PI * f) / rate);
    const k = 1 / Math.min(Math.max(q, 0.1), 40);
    this.#k = k;
    this.#a1 = 1 / (1 + g * (g + k));
    this.#a2 = g * this.#a1;
    this.#a3 = g * this.#a2;
  }

  process(v0: number): number {
    const v3 = v0 - this.#ic2;
    const v1 = this.#a1 * this.#ic1 + this.#a2 * v3;
    const v2 = this.#ic2 + this.#a2 * this.#ic1 + this.#a3 * v3;
    this.#ic1 = 2 * v1 - this.#ic1;
    this.#ic2 = 2 * v2 - this.#ic2;
    switch (this.type) {
      case 'lowpass':
        return v2;
      case 'bandpass':
        return v1;
      case 'highpass':
        return v0 - this.#k * v1 - v2;
      case 'notch':
        return v0 - this.#k * v1;
    }
  }

  /** Flush tiny state values to zero (call once per block). */
  settle(): void {
    this.#ic1 = flush(this.#ic1);
    this.#ic2 = flush(this.#ic2);
  }
}
