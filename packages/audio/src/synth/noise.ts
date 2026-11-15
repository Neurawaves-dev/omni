/**
 * Seeded noise: white (uniform), pink (-3 dB per octave, a sum of one-pole
 * filters after Paul Kellet's published coefficients) and brown (-6 dB per
 * octave, leaky integration). Each generator draws from a core rng stream,
 * so the same seed, node and key always give the same samples.
 */
import type { Rng } from '@omni/core';

export const NOISE_COLORS = ['white', 'pink', 'brown'] as const;
export type NoiseColor = (typeof NOISE_COLORS)[number];

/** Scales that give each color about the same RMS as uniform white noise in [-1, 1) (0.577). */
const PINK_SCALE = 0.105;
const BROWN_SCALE = 3.2;

export class Noise {
  readonly color: NoiseColor;
  readonly #rng: Rng;
  #b0 = 0;
  #b1 = 0;
  #b2 = 0;
  #b3 = 0;
  #b4 = 0;
  #b5 = 0;
  #b6 = 0;

  constructor(color: NoiseColor, stream: Rng) {
    this.color = color;
    this.#rng = stream;
  }

  /** The next white sample in [-1, 1). */
  white(): number {
    return this.#rng.uint32() / 2147483648 - 1;
  }

  next(): number {
    const w = this.white();
    if (this.color === 'white') return w;
    if (this.color === 'brown') {
      this.#b0 = (this.#b0 + 0.02 * w) / 1.02;
      return this.#b0 * BROWN_SCALE;
    }
    this.#b0 = 0.99886 * this.#b0 + w * 0.0555179;
    this.#b1 = 0.99332 * this.#b1 + w * 0.0750759;
    this.#b2 = 0.969 * this.#b2 + w * 0.153852;
    this.#b3 = 0.8665 * this.#b3 + w * 0.3104856;
    this.#b4 = 0.55 * this.#b4 + w * 0.5329522;
    this.#b5 = -0.7616 * this.#b5 - w * 0.016898;
    const pink = this.#b0 + this.#b1 + this.#b2 + this.#b3 + this.#b4 + this.#b5 + this.#b6 + w * 0.5362;
    this.#b6 = w * 0.115926;
    return pink * PINK_SCALE;
  }

  /** Fill a buffer with noise. */
  fill(out: Float32Array, start = 0, end = out.length): void {
    for (let i = start; i < end; i++) out[i] = this.next();
  }
}
