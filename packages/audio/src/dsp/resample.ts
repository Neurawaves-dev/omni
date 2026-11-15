/**
 * Sample-rate conversion for clips that are not at 48 kHz: a windowed-sinc
 * interpolator (Kaiser window, beta 8.6, 24 zero crossings each side) read
 * from a finely sampled kernel table. When downsampling, the cutoff drops to
 * 95% of the new Nyquist frequency so nothing aliases.
 */
import type { AudioData } from '../buffer.ts';
import { besselI0 } from './fft.ts';

const ZEROS = 24;
const STEPS = 512;
const BETA = 8.6;

let table: Float64Array | undefined;

/** sinc(x) * kaiser(x / ZEROS) for x = i / STEPS, i = 0 .. ZEROS * STEPS (+1 guard). */
function kernel(): Float64Array {
  if (table !== undefined) return table;
  const n = ZEROS * STEPS + 2;
  const out = new Float64Array(n);
  const norm = besselI0(BETA);
  for (let i = 0; i < n; i++) {
    const x = i / STEPS;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const w = x / ZEROS;
    out[i] = w >= 1 ? 0 : (sinc * besselI0(BETA * Math.sqrt(1 - w * w))) / norm;
  }
  table = out;
  return out;
}

function lookup(k: Float64Array, x: number): number {
  const a = Math.abs(x) * STEPS;
  const i = Math.floor(a);
  if (i >= ZEROS * STEPS) return 0;
  const f = a - i;
  const v0 = k[i] as number;
  return v0 + ((k[i + 1] as number) - v0) * f;
}

/** Resample one channel from rate `from` to rate `to`. */
export function resampleChannel(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input.slice();
  const k = kernel();
  const ratio = from / to;
  const cutoff = ratio > 1 ? 0.95 / ratio : 1;
  const span = Math.ceil(ZEROS / cutoff);
  const length = Math.max(0, Math.round((input.length * to) / from));
  const out = new Float32Array(length);
  const n = input.length;
  for (let j = 0; j < length; j++) {
    const x = j * ratio;
    const center = Math.floor(x);
    let sum = 0;
    for (let i = center - span + 1; i <= center + span; i++) {
      if (i < 0 || i >= n) continue;
      sum += (input[i] as number) * lookup(k, (x - i) * cutoff);
    }
    out[j] = sum * cutoff;
  }
  return out;
}

/** Resample audio to `rate` (every channel). */
export function resample(data: AudioData, rate: number): AudioData {
  if (data.sampleRate === rate) return data;
  return { sampleRate: rate, channels: data.channels.map((c) => resampleChannel(c, data.sampleRate, rate)) };
}
