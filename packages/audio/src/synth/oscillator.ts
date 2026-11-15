/**
 * Band-limited oscillators. Saw, square and pulse correct their jumps with
 * polyBLEP residuals, and the triangle corrects its corners with polyBLAMP
 * residuals (the integral of polyBLEP), which keeps aliasing low without
 * oversampling. Phase runs in [0, 1) as a float64.
 */

export const WAVES = ['sine', 'triangle', 'saw', 'square', 'pulse'] as const;
export type Wave = (typeof WAVES)[number];

/** Residual of a jump of height 2 at phase 0, for a phase increment dt (two-sample polyBLEP). */
export function polyBlep(t: number, dt: number): number {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

/** Residual of a unit change of slope (per sample) at phase 0: the integral of the polyBLEP residual. */
export function polyBlamp(t: number, dt: number): number {
  if (t < dt) {
    const x = 1 - t / dt;
    return (x * x * x) / 6;
  }
  if (t > 1 - dt) {
    const x = 1 + (t - 1) / dt;
    return (x * x * x) / 6;
  }
  return 0;
}

/** One sample of a wave at phase t in [0, 1) with phase increment dt (frequency / sample rate). */
export function waveSample(wave: Wave, t: number, dt: number, width = 0.5): number {
  switch (wave) {
    case 'sine':
      return Math.sin(2 * Math.PI * t);
    case 'saw':
      return 2 * t - 1 - polyBlep(t, dt);
    case 'square': {
      const naive = t < 0.5 ? 1 : -1;
      const half = t + 0.5 >= 1 ? t - 0.5 : t + 0.5;
      return naive + polyBlep(t, dt) - polyBlep(half, dt);
    }
    case 'pulse': {
      const w = Math.min(Math.max(width, 0.01), 0.99);
      const naive = t < w ? 1 : -1;
      const shifted = t - w < 0 ? t - w + 1 : t - w;
      // Centered: the naive pulse has a DC offset of 2w - 1.
      return naive + polyBlep(t, dt) - polyBlep(shifted, dt) - (2 * w - 1);
    }
    case 'triangle': {
      // 1 at phase 0, -1 at phase 0.5: the slope changes by -8 dt per sample at 0 and +8 dt at 0.5.
      const naive = 4 * Math.abs(t - 0.5) - 1;
      const half = t + 0.5 >= 1 ? t - 0.5 : t + 0.5;
      const step = 8 * dt;
      return naive - step * polyBlamp(t, dt) + step * polyBlamp(half, dt);
    }
  }
}

/** An oscillator with its own phase. */
export class Oscillator {
  readonly wave: Wave;
  readonly width: number;
  phase: number;

  constructor(wave: Wave, phase = 0, width = 0.5) {
    this.wave = wave;
    this.width = width;
    this.phase = phase - Math.floor(phase);
  }

  /** The next sample at `frequency` Hz for sample rate `rate`. */
  next(frequency: number, rate: number): number {
    const dt = Math.min(Math.abs(frequency) / rate, 0.5);
    const value = waveSample(this.wave, this.phase, dt, this.width);
    let p = this.phase + dt;
    if (p >= 1) p -= 1;
    this.phase = p;
    return value;
  }

  /**
   * Fill out[0..n) with samples whose frequency at sample j is f0 + df * (k0 + j).
   * The same samples as n calls of next(), with the wave chosen once.
   */
  render(out: Float64Array, n: number, f0: number, df: number, k0: number, rate: number): void {
    let phase = this.phase;
    const wave = this.wave;
    for (let j = 0; j < n; j++) {
      const dt = Math.min(Math.abs(f0 + df * (k0 + j)) / rate, 0.5);
      let v: number;
      if (wave === 'saw') v = 2 * phase - 1 - polyBlep(phase, dt);
      else if (wave === 'sine') v = Math.sin(2 * Math.PI * phase);
      else v = waveSample(wave, phase, dt, this.width);
      out[j] = v;
      phase += dt;
      if (phase >= 1) phase -= 1;
    }
    this.phase = phase;
  }
}
