/** Test signals and helpers for @omni/audio tests. */
import { rng } from '@omni/core';
import type { AudioData } from '../src/buffer.ts';
import { SAMPLE_RATE } from '../src/constants.ts';
import { Noise } from '../src/synth/noise.ts';

export { checkProperty, MIN_RUNS } from '../../core/test/property.ts';

/** A sine in every channel: peak amplitude from dBFS, with optional fades (seconds) at both ends. */
export function sine(
  options: {
    frequency?: number;
    dbfs?: number;
    seconds?: number;
    channels?: number;
    phase?: number;
    fade?: number;
  } = {},
): AudioData {
  const f = options.frequency ?? 1000;
  const a = 10 ** ((options.dbfs ?? -20) / 20);
  const n = Math.round((options.seconds ?? 10) * SAMPLE_RATE);
  const fade = Math.round((options.fade ?? 0) * SAMPLE_RATE);
  const phase = options.phase ?? 0;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let g = a;
    if (i < fade) g *= i / fade;
    if (n - 1 - i < fade) g *= (n - 1 - i) / fade;
    x[i] = g * Math.sin((2 * Math.PI * f * i) / SAMPLE_RATE + phase);
  }
  return { sampleRate: SAMPLE_RATE, channels: Array.from({ length: options.channels ?? 2 }, () => x.slice()) };
}

/** Seeded pink noise, independent per channel, scaled by a gain in dB. */
export function pinkNoise(options: { seed?: number; seconds?: number; gainDb?: number } = {}): AudioData {
  const n = Math.round((options.seconds ?? 10) * SAMPLE_RATE);
  const g = 10 ** ((options.gainDb ?? -6) / 20);
  const channels = [0, 1].map((c) => {
    const noise = new Noise('pink', rng(options.seed ?? 1, 'test/pink', `ch${c}`));
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = noise.next() * g;
    return x;
  });
  return { sampleRate: SAMPLE_RATE, channels };
}

/** Concatenate stereo segments of sines at levels (Tech 3341 style): [[seconds, dbfs], ...]. */
export function sineSegments(segments: [number, number][], frequency = 1000): AudioData {
  const parts = segments.map(([seconds, dbfs]) => sine({ seconds, dbfs, frequency }));
  const n = parts.reduce((s, p) => s + (p.channels[0] as Float32Array).length, 0);
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  let at = 0;
  for (const p of parts) {
    l.set(p.channels[0] as Float32Array, at);
    r.set(p.channels[1] as Float32Array, at);
    at += (p.channels[0] as Float32Array).length;
  }
  return { sampleRate: SAMPLE_RATE, channels: [l, r] };
}

export const db = (linear: number): number => 20 * Math.log10(linear);

/** Largest absolute sample over all channels. */
export function samplePeak(data: AudioData): number {
  let peak = 0;
  for (const c of data.channels) for (const v of c) peak = Math.max(peak, Math.abs(v));
  return peak;
}

/** True when two audio buffers are identical bit for bit. */
export function sameBits(a: AudioData, b: AudioData): boolean {
  if (a.channels.length !== b.channels.length) return false;
  return a.channels.every((c, i) => {
    const d = b.channels[i] as Float32Array;
    if (c.length !== d.length) return false;
    const x = new Uint32Array(c.buffer, c.byteOffset, c.length);
    const y = new Uint32Array(d.buffer, d.byteOffset, d.length);
    for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) return false;
    return true;
  });
}
