/**
 * Loudness per ITU-R BS.1770-4 and EBU R128: K-weighting, momentary (400 ms),
 * short-term (3 s) and gated integrated loudness, loudness range (EBU Tech
 * 3342) and true peak (4x oversampled). Works on 48 kHz audio, the engine's
 * rate; K-weighting coefficients are the ones the standard gives for 48 kHz.
 */
import type { AudioData } from '../buffer.ts';
import { SAMPLE_RATE } from '../constants.ts';
import { type BiquadCoefficients, MonoBiquad } from '../dsp/biquad.ts';
import { truePeaks } from '../dsp/oversample.ts';
import { audioError } from '../errors.ts';

/** The two K-weighting stages at 48 kHz (BS.1770-4, Tables 1 and 2). */
export const K_WEIGHTING: { readonly shelf: BiquadCoefficients; readonly highpass: BiquadCoefficients } = {
  shelf: {
    b0: 1.53512485958697,
    b1: -2.69169618940638,
    b2: 1.19839281085285,
    a1: -1.69065929318241,
    a2: 0.73248077421585,
  },
  highpass: { b0: 1, b1: -2, b2: 1, a1: -1.99004745483398, a2: 0.99007225036621 },
};

/** Gates from BS.1770-4: blocks below -70 LUFS, then blocks 10 LU below the mean, are left out. */
export const ABSOLUTE_GATE = -70;
export const RELATIVE_GATE = -10;
/** EBU Tech 3342: loudness range gates short-term values 20 LU below their mean. */
export const RANGE_RELATIVE_GATE = -20;

/** 100 ms steps; momentary blocks are 4 steps, short-term windows 30. */
const STEP = SAMPLE_RATE / 10;

export type LoudnessReport = {
  /** Gated integrated loudness in LUFS; -Infinity when every block is below the absolute gate. */
  integrated: number;
  /** Loudest momentary (400 ms) value in LUFS. */
  momentaryMax: number;
  /** Loudest short-term (3 s) value in LUFS. */
  shortTermMax: number;
  /** Loudness range in LU (EBU Tech 3342). */
  range: number;
  /** Largest 4x-oversampled absolute value over all channels, in dBTP. */
  truePeak: number;
  /** Largest absolute sample value, in dBFS. */
  samplePeak: number;
  /** Momentary loudness every 100 ms (the block ending at (i + 4) * 100 ms). */
  momentary: Float64Array;
  /** Short-term loudness every 100 ms (the window ending at (i + 30) * 100 ms). */
  shortTerm: Float64Array;
};

/** Channel weights for 1 to 5 channels (L, R, C, Ls, Rs); the LFE and others are not counted beyond these. */
const WEIGHTS = [1, 1, 1, 1.41, 1.41];

/** K-weighted energy of each 100 ms step, summed over channels with their weights. */
export function stepEnergies(data: AudioData): Float64Array {
  if (data.sampleRate !== SAMPLE_RATE) {
    throw audioError('OMNI_AUDIO_SAMPLE_RATE', `Loudness is measured at ${SAMPLE_RATE} Hz, got ${data.sampleRate} Hz.`);
  }
  const frames = data.channels[0]?.length ?? 0;
  const steps = Math.floor(frames / STEP);
  const energy = new Float64Array(steps);
  data.channels.forEach((channel, c) => {
    const weight = WEIGHTS[c] ?? 0;
    if (weight === 0) return;
    const shelf = new MonoBiquad(K_WEIGHTING.shelf);
    const highpass = new MonoBiquad(K_WEIGHTING.highpass);
    for (let s = 0; s < steps; s++) {
      let sum = 0;
      const end = (s + 1) * STEP;
      for (let i = s * STEP; i < end; i++) {
        const y = highpass.step(shelf.step(channel[i] as number));
        sum += y * y;
      }
      energy[s] = (energy[s] as number) + weight * sum;
    }
  });
  return energy;
}

const lufs = (meanSquare: number): number => (meanSquare > 0 ? -0.691 + 10 * Math.log10(meanSquare) : -Infinity);

/** Mean-square energy of windows of `width` steps, one window starting at every step (summed directly, no running sums). */
function windows(energy: Float64Array, width: number): Float64Array {
  const count = Math.max(0, energy.length - width + 1);
  const out = new Float64Array(count);
  for (let start = 0; start < count; start++) {
    let sum = 0;
    for (let j = start; j < start + width; j++) sum += energy[j] as number;
    out[start] = sum / (width * STEP);
  }
  return out;
}

function maxOf(values: Float64Array): number {
  let max = -Infinity;
  for (const v of values) if (v > max) max = v;
  return max;
}

/** Gated integrated loudness from 400 ms block energies (mean squares). */
export function gatedLoudness(blocks: Float64Array): number {
  let sum = 0;
  let count = 0;
  for (const z of blocks) {
    if (lufs(z) > ABSOLUTE_GATE) {
      sum += z;
      count++;
    }
  }
  if (count === 0) return -Infinity;
  const relative = lufs(sum / count) + RELATIVE_GATE;
  let gatedSum = 0;
  let gatedCount = 0;
  for (const z of blocks) {
    const l = lufs(z);
    if (l > ABSOLUTE_GATE && l > relative) {
      gatedSum += z;
      gatedCount++;
    }
  }
  return gatedCount === 0 ? -Infinity : lufs(gatedSum / gatedCount);
}

/** Loudness range from short-term energies: the spread between the 10th and 95th percentiles of the gated values. */
function loudnessRange(shortTerm: Float64Array): number {
  const kept: number[] = [];
  let sum = 0;
  for (const z of shortTerm) {
    if (lufs(z) > ABSOLUTE_GATE) {
      kept.push(z);
      sum += z;
    }
  }
  if (kept.length === 0) return 0;
  const gate = lufs(sum / kept.length) + RANGE_RELATIVE_GATE;
  const values = kept
    .map(lufs)
    .filter((l) => l > gate)
    .sort((a, b) => a - b);
  if (values.length === 0) return 0;
  const at = (p: number): number => values[Math.min(values.length - 1, Math.round(p * (values.length - 1)))] as number;
  return at(0.95) - at(0.1);
}

/** Measure loudness and peaks of 48 kHz audio. */
export function measureLoudness(data: AudioData): LoudnessReport {
  const energy = stepEnergies(data);
  const blocks = windows(energy, 4);
  const short = windows(energy, 30);
  const momentary = blocks.map(lufs);
  const shortTerm = short.map(lufs);
  let samplePeak = 0;
  for (const channel of data.channels) {
    for (let i = 0; i < channel.length; i++) {
      const v = Math.abs(channel[i] as number);
      if (v > samplePeak) samplePeak = v;
    }
  }
  const peak = Math.max(0, ...truePeaks(data.channels));
  return {
    integrated: gatedLoudness(blocks),
    momentaryMax: maxOf(momentary),
    shortTermMax: maxOf(shortTerm),
    range: loudnessRange(short),
    truePeak: 20 * Math.log10(peak),
    samplePeak: 20 * Math.log10(samplePeak),
    momentary,
    shortTerm,
  };
}

/** Integrated loudness only, in LUFS (skips the true-peak pass). */
export function integratedLoudness(data: AudioData): number {
  return gatedLoudness(windows(stepEnergies(data), 4));
}
