/**
 * ADSR envelopes and breakpoint curves for the synth, both closed form: the
 * value at any time after the trigger is computed directly, never stepped,
 * so a voice renders the same whatever block it starts in.
 */

export const ENVELOPE_CURVES = ['linear', 'exponential'] as const;
export type EnvelopeCurve = (typeof ENVELOPE_CURVES)[number];

export type EnvelopeSpec = {
  /** Seconds from 0 to 1. Default 0.005. */
  attack?: number;
  /** Seconds from 1 to the sustain level. Default 0.1. */
  decay?: number;
  /** Level held while the gate is open, 0..1. Default 0 (a one-shot). */
  sustain?: number;
  /** Seconds from the level at gate close to 0. Default 0.05. */
  release?: number;
  /** Shape of decay and release: exponential curves fall fast, then slow. Default "exponential". */
  curve?: EnvelopeCurve;
};

/** Steepness of exponential segments: they fall to e^-K of the way, then are rescaled to end exactly at the target. */
const K = 5;
const EXP_END = Math.exp(-K);

/** Progress 0..1 of a falling segment at u in [0, 1]: exponential or linear, exactly 0 at 0 and 1 at 1. */
function fall(u: number, curve: EnvelopeCurve): number {
  if (curve === 'linear') return u;
  return (1 - Math.exp(-K * u)) / (1 - EXP_END);
}

export class Envelope {
  readonly attack: number;
  readonly decay: number;
  readonly sustain: number;
  readonly release: number;
  readonly curve: EnvelopeCurve;
  /** Seconds the gate stays open. */
  readonly gate: number;
  readonly #closeLevel: number;

  constructor(spec: EnvelopeSpec, gate: number) {
    this.attack = Math.max(0, spec.attack ?? 0.005);
    this.decay = Math.max(0, spec.decay ?? 0.1);
    this.sustain = Math.min(1, Math.max(0, spec.sustain ?? 0));
    this.release = Math.max(0, spec.release ?? 0.05);
    this.curve = spec.curve ?? 'exponential';
    this.gate = Math.max(0, gate);
    this.#closeLevel = this.#open(this.gate);
  }

  /** Total length in seconds: the gate plus the release. */
  get length(): number {
    return this.gate + this.release;
  }

  /** Level while the gate is open, at time t since the trigger. */
  #open(t: number): number {
    if (t < this.attack) return t / this.attack;
    const d = t - this.attack;
    if (d < this.decay) return 1 - (1 - this.sustain) * fall(d / this.decay, this.curve);
    return this.sustain;
  }

  /** Level at time t (seconds) since the trigger. */
  at(t: number): number {
    if (t < 0) return 0;
    if (t < this.gate) return this.#open(t);
    const r = t - this.gate;
    if (r >= this.release) return 0;
    return this.#closeLevel * (1 - fall(r / this.release, this.curve));
  }
}

export const CURVE_SHAPES = ['linear', 'exponential'] as const;
export type CurveShape = (typeof CURVE_SHAPES)[number];

/** A value, or breakpoints [[seconds, value], ...] from the trigger, linear or exponential between points. */
export type CurveSpec = number | { points: [number, number][]; shape?: CurveShape };

/** A compiled breakpoint curve. Before the first point the first value holds; after the last, the last. */
export class Curve {
  readonly #times: Float64Array;
  readonly #values: Float64Array;
  readonly #exponential: boolean;
  readonly constant: number | undefined;

  constructor(spec: CurveSpec, scale = 1) {
    if (typeof spec === 'number') {
      this.#times = new Float64Array(0);
      this.#values = new Float64Array(0);
      this.#exponential = false;
      this.constant = spec * scale;
      return;
    }
    const points = [...spec.points].sort((a, b) => a[0] - b[0]);
    this.#times = Float64Array.from(points, (p) => p[0]);
    this.#values = Float64Array.from(points, (p) => p[1] * scale);
    this.#exponential = spec.shape === 'exponential' && points.every((p) => p[1] > 0);
    this.constant = points.length === 1 ? (this.#values[0] as number) : undefined;
  }

  at(t: number): number {
    if (this.constant !== undefined) return this.constant;
    const times = this.#times;
    const values = this.#values;
    const n = times.length;
    if (t <= (times[0] as number)) return values[0] as number;
    if (t >= (times[n - 1] as number)) return values[n - 1] as number;
    let i = 1;
    while ((times[i] as number) < t) i++;
    const t0 = times[i - 1] as number;
    const t1 = times[i] as number;
    const v0 = values[i - 1] as number;
    const v1 = values[i] as number;
    const u = t1 === t0 ? 1 : (t - t0) / (t1 - t0);
    return this.#exponential ? v0 * (v1 / v0) ** u : v0 + (v1 - v0) * u;
  }

  /** Last breakpoint time (0 for constants). */
  get end(): number {
    return this.#times.length === 0 ? 0 : (this.#times[this.#times.length - 1] as number);
  }
}
