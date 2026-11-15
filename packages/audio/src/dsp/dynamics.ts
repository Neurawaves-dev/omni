/**
 * Dynamics: an envelope follower, a feed-forward compressor with a soft knee,
 * and the ducker that lowers music under a voice. All are per sample and
 * stereo-linked (one gain for both channels, from the louder channel).
 */
import { flush, SAMPLE_RATE } from '../constants.ts';

/** One-pole smoothing coefficient for a time constant in seconds. */
export function timeCoefficient(seconds: number): number {
  return seconds <= 0 ? 0 : Math.exp(-1 / (seconds * SAMPLE_RATE));
}

/** A peak envelope follower: rises with the attack time constant and falls with the release. */
export class EnvelopeFollower {
  readonly #attack: number;
  readonly #release: number;
  value = 0;

  constructor(attack: number, release: number) {
    this.#attack = timeCoefficient(attack);
    this.#release = timeCoefficient(release);
  }

  next(level: number): number {
    const c = level > this.value ? this.#attack : this.#release;
    this.value = flush(level + c * (this.value - level));
    return this.value;
  }

  reset(): void {
    this.value = 0;
  }
}

export type CompressorSettings = {
  threshold: number;
  ratio: number;
  attack: number;
  release: number;
  knee: number;
  makeup: number;
};

/** The static curve: dB of gain change (<= 0) for a level in dBFS. */
export function compressorCurve(levelDb: number, s: Pick<CompressorSettings, 'threshold' | 'ratio' | 'knee'>): number {
  const over = levelDb - s.threshold;
  const slope = 1 / s.ratio - 1;
  if (s.knee > 0 && 2 * Math.abs(over) <= s.knee) {
    const x = over + s.knee / 2;
    return (slope * x * x) / (2 * s.knee);
  }
  return over > 0 ? slope * over : 0;
}

export class Compressor {
  readonly s: CompressorSettings;
  readonly #attack: number;
  readonly #release: number;
  #reduction = 0;
  /** Deepest gain reduction so far, in dB (<= 0). */
  deepest = 0;

  constructor(settings: CompressorSettings) {
    this.s = settings;
    this.#attack = timeCoefficient(settings.attack);
    this.#release = timeCoefficient(settings.release);
  }

  /** Compress l and r in place, detecting on (dl, dr): the sidechain, or the input itself. */
  process(l: Float32Array, r: Float32Array, dl: Float32Array, dr: Float32Array, length: number): void {
    const makeup = this.s.makeup;
    for (let i = 0; i < length; i++) {
      const level = Math.max(Math.abs(dl[i] as number), Math.abs(dr[i] as number));
      const target = level > 1e-12 ? compressorCurve(20 * Math.log10(level), this.s) : 0;
      // Falling (more reduction) follows the attack; recovering follows the release.
      const c = target < this.#reduction ? this.#attack : this.#release;
      this.#reduction = target + c * (this.#reduction - target);
      if (this.#reduction < this.deepest) this.deepest = this.#reduction;
      const gain = 10 ** ((this.#reduction + makeup) / 20);
      l[i] = (l[i] as number) * gain;
      r[i] = (r[i] as number) * gain;
    }
  }
}

export type DuckSettings = {
  /** dB of reduction while ducked (>= 0). */
  amount: number;
  /** Sidechain level in dBFS above which ducking starts. */
  threshold: number;
  attack: number;
  release: number;
  hold: number;
};

/** Width of the soft knee around the duck threshold, in dB. */
const DUCK_KNEE = 6;

/**
 * Sidechain ducking. An envelope follower on the sidechain gives a level; the
 * share of ducking (0..1) rises through a 6 dB knee around the threshold, is
 * held for `hold` seconds after it falls, and is smoothed with the attack and
 * release times. The gain is 10^(-amount * share / 20), always between
 * -amount dB and 0 dB, so ducking never raises a signal.
 */
export class Ducker {
  readonly s: DuckSettings;
  readonly #follower = new EnvelopeFollower(0.005, 0.06);
  readonly #attack: number;
  readonly #release: number;
  readonly #holdSamples: number;
  #held = 0;
  #heldFor = 0;
  #share = 0;
  /** Lowest gain applied so far (1 = never ducked). */
  minGain = 1;

  constructor(settings: DuckSettings) {
    this.s = settings;
    this.#attack = timeCoefficient(settings.attack);
    this.#release = timeCoefficient(settings.release);
    this.#holdSamples = Math.round(settings.hold * SAMPLE_RATE);
  }

  /** The gain for one sample of sidechain (sl, sr). */
  gain(sl: number, sr: number): number {
    const level = this.#follower.next(Math.max(Math.abs(sl), Math.abs(sr)));
    const db = level > 1e-12 ? 20 * Math.log10(level) : -240;
    const u = (db - this.s.threshold) / DUCK_KNEE + 0.5;
    const target = u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
    if (target >= this.#held) {
      this.#held = target;
      this.#heldFor = 0;
    } else if (this.#heldFor < this.#holdSamples) {
      this.#heldFor++;
    } else {
      this.#held = target;
    }
    const c = this.#held > this.#share ? this.#attack : this.#release;
    this.#share = flush(this.#held + c * (this.#share - this.#held));
    const share = Math.min(1, Math.max(0, this.#share));
    const gain = Math.min(1, 10 ** ((-this.s.amount * share) / 20));
    if (gain < this.minGain) this.minGain = gain;
    return gain;
  }

  /** Duck l and r in place by the sidechain (sl, sr). */
  process(l: Float32Array, r: Float32Array, sl: Float32Array, sr: Float32Array, length: number): void {
    for (let i = 0; i < length; i++) {
      const g = this.gain(sl[i] as number, sr[i] as number);
      l[i] = (l[i] as number) * g;
      r[i] = (r[i] as number) * g;
    }
  }

  /** True when the ducker is fully recovered and the follower is silent. */
  get idle(): boolean {
    return this.#share === 0 && this.#held === 0 && this.#follower.value === 0;
  }
}
