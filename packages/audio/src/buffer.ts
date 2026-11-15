/** Audio buffers: decoded clips and mixes (planar Float32), and the stereo blocks the engine passes between nodes. */
import { BLOCK } from './constants.ts';

/** Planar audio: one Float32Array per channel, all the same length. */
export type AudioData = {
  sampleRate: number;
  channels: Float32Array[];
};

/** Number of frames (samples per channel). */
export function frameCount(data: AudioData): number {
  return data.channels[0]?.length ?? 0;
}

/** Duration in seconds. */
export function durationOf(data: AudioData): number {
  return frameCount(data) / data.sampleRate;
}

/** A silent buffer with the given channel count and length. */
export function silence(channels: number, frames: number, sampleRate: number): AudioData {
  return { sampleRate, channels: Array.from({ length: channels }, () => new Float32Array(frames)) };
}

/** The same audio as two channels: mono is duplicated, extra channels are dropped after folding into L and R. */
export function toStereo(data: AudioData): AudioData {
  const [first, second] = data.channels;
  if (first === undefined) return silence(2, 0, data.sampleRate);
  if (data.channels.length === 1) return { sampleRate: data.sampleRate, channels: [first, first.slice()] };
  if (data.channels.length === 2 && second !== undefined) return data;
  // More than two channels: fold odd channels left and even channels right, at -3 dB each beyond the front pair.
  const n = first.length;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const fold = Math.SQRT1_2;
  data.channels.forEach((channel, c) => {
    const target = c % 2 === 0 ? left : right;
    const weight = c < 2 ? 1 : fold;
    for (let i = 0; i < n; i++) target[i] = (target[i] as number) + (channel[i] as number) * weight;
  });
  return { sampleRate: data.sampleRate, channels: [left, right] };
}

/** Interleave planar channels into one Float32Array (L0 R0 L1 R1 ...). */
export function interleave(data: AudioData): Float32Array {
  const channels = data.channels;
  const c = channels.length;
  const n = frameCount(data);
  const out = new Float32Array(n * c);
  for (let ch = 0; ch < c; ch++) {
    const src = channels[ch] as Float32Array;
    for (let i = 0, j = ch; i < n; i++, j += c) out[j] = src[i] as number;
  }
  return out;
}

/** A stereo block of BLOCK frames passed between nodes. `silent` is true when both channels are all zeros. */
export class Block {
  readonly l = new Float32Array(BLOCK);
  readonly r = new Float32Array(BLOCK);
  silent = true;

  clear(): void {
    if (!this.silent) {
      this.l.fill(0);
      this.r.fill(0);
      this.silent = true;
    }
  }

  /** Add another block into this one. */
  add(other: Block): void {
    if (other.silent) return;
    const { l, r } = this;
    const ol = other.l;
    const or = other.r;
    if (this.silent) {
      l.set(ol);
      r.set(or);
    } else {
      for (let i = 0; i < BLOCK; i++) {
        l[i] = (l[i] as number) + (ol[i] as number);
        r[i] = (r[i] as number) + (or[i] as number);
      }
    }
    this.silent = false;
  }

  copy(other: Block): void {
    if (other.silent) {
      this.clear();
      return;
    }
    this.l.set(other.l);
    this.r.set(other.r);
    this.silent = false;
  }

  /** Mark silent if every sample is zero (after processing that may have produced silence). */
  detectSilence(): void {
    const { l, r } = this;
    for (let i = 0; i < BLOCK; i++) {
      if (l[i] !== 0 || r[i] !== 0) {
        this.silent = false;
        return;
      }
    }
    this.silent = true;
  }
}
