/**
 * A generated room impulse response: seeded early reflections, then
 * exponentially decaying noise whose brightness falls over time (damping).
 * Left and right use independent noise, so the tail is wide. The response is
 * normalized to unit energy per channel: the wet signal is about as loud as
 * the dry one.
 */
import type { Rng } from '@omni/core';
import { SAMPLE_RATE } from '../constants.ts';

export type ImpulseSpec = {
  /** RT60: seconds for the tail to fall by 60 dB. */
  decay: number;
  /** Seconds of silence before the response. */
  preDelay: number;
  /** 0..1: how much faster high frequencies die away. */
  damping: number;
};

/** Longest response generated, in seconds (decays beyond this are cut). */
export const MAX_IMPULSE_SECONDS = 8;

function channel(spec: ImpulseSpec, random: Rng, length: number): Float32Array {
  const out = new Float32Array(length);
  const pre = Math.round(spec.preDelay * SAMPLE_RATE);
  const decay = Math.max(spec.decay, 0.05);
  // Early reflections in the first 80 ms after the pre-delay.
  for (let k = 0; k < 12; k++) {
    const at = pre + Math.round(random.range(0.002, 0.08) * SAMPLE_RATE);
    if (at >= length) continue;
    const t = (at - pre) / SAMPLE_RATE;
    const sign = random.chance() ? 1 : -1;
    out[at] = (out[at] as number) + sign * random.range(0.3, 0.9) * 10 ** ((-3 * t) / decay);
  }
  // The diffuse tail: noise under an exponential envelope, through a low-pass that closes over time.
  let state = 0;
  let coef = 0;
  const startCutoff = 16_000;
  const endCutoff = startCutoff * (1 / 32) ** Math.min(Math.max(spec.damping, 0), 1);
  for (let i = pre; i < length; i++) {
    const t = (i - pre) / SAMPLE_RATE;
    if ((i - pre) % 64 === 0) {
      const cutoff = startCutoff * (endCutoff / startCutoff) ** Math.min(t / decay, 1);
      coef = Math.exp((-2 * Math.PI * cutoff) / SAMPLE_RATE);
    }
    const noise = random.uint32() / 2147483648 - 1;
    state = noise + coef * (state - noise);
    // Onset ramp over 5 ms so the tail builds up after the early reflections.
    const onset = Math.min(1, t / 0.005);
    out[i] = (out[i] as number) + 0.35 * state * onset * 10 ** ((-3 * t) / decay);
  }
  // A short fade at the end, so the cut is silent.
  const fade = Math.min(length - pre, Math.round(0.05 * SAMPLE_RATE));
  for (let i = 0; i < fade; i++) {
    const j = length - 1 - i;
    out[j] = (out[j] as number) * (i / fade);
  }
  let energy = 0;
  for (let i = 0; i < length; i++) energy += (out[i] as number) ** 2;
  const scale = energy > 0 ? 1 / Math.sqrt(energy) : 0;
  for (let i = 0; i < length; i++) out[i] = (out[i] as number) * scale;
  return out;
}

/** Generate a stereo impulse response. `left` and `right` are independent seeded streams. */
export function generateImpulse(spec: ImpulseSpec, left: Rng, right: Rng): { l: Float32Array; r: Float32Array } {
  const seconds = Math.min(spec.preDelay + spec.decay * 1.05, MAX_IMPULSE_SECONDS);
  const length = Math.max(Math.round(seconds * SAMPLE_RATE), 256);
  return { l: channel(spec, left, length), r: channel(spec, right, length) };
}
