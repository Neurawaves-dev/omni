/**
 * Onsets, tempo and beats. The onset envelope is the spectral flux of an
 * STFT (Hann, 2048-sample frames, 512-sample hop, frames centered on their
 * time), taken over log magnitudes of sixth-octave bands from 30 Hz to
 * 16 kHz so a kick weighs as much as a hi-hat. Onsets are its peaks above an
 * adaptive threshold (a moving median plus a share of the moving mean).
 * Tempo is the lag that maximizes the envelope's autocorrelation weighted by
 * a log-normal prior around 120 BPM. Beats come from dynamic programming
 * that trades onset strength against deviation from that period (Ellis
 * 2007), then each beat moves to the envelope peak next to it.
 */
import type { AudioData } from '../buffer.ts';
import { SAMPLE_RATE } from '../constants.ts';
import { Fft, hann } from '../dsp/fft.ts';
import { audioError } from '../errors.ts';

export const FRAME = 2048;
export const HOP = 512;
/** Envelope frames per second (93.75 at 48 kHz). */
export const ENVELOPE_RATE = SAMPLE_RATE / HOP;

export type BeatOptions = {
  /** Tempo the prior favors, in BPM. Default 120. */
  preferredTempo?: number;
  /** Width of the tempo prior in octaves. Default 1.4. */
  tempoSpread?: number;
  /** Allowed tempo range in BPM. Default [50, 220]. */
  tempoRange?: [number, number];
  /** How strongly beats keep to the period (higher is stricter). Default 100. */
  tightness?: number;
};

export type BeatAnalysis = {
  /** Beats per minute. */
  tempo: number;
  /** Seconds between beats. */
  period: number;
  /** Beat times in seconds, ascending. */
  beats: number[];
  /** Onset times in seconds, ascending. */
  onsets: number[];
  /** The onset envelope (spectral flux per frame, frame i at i * HOP / 48000 s). */
  envelope: Float32Array;
};

/** Mono mix of the channels. */
function mono(data: AudioData): Float32Array {
  const n = data.channels[0]?.length ?? 0;
  const out = new Float32Array(n);
  const k = 1 / Math.max(1, data.channels.length);
  for (const c of data.channels) for (let i = 0; i < n; i++) out[i] = (out[i] as number) + (c[i] as number) * k;
  return out;
}

/** Spectral flux over log-spaced bands, one value per hop, frames centered on i * HOP. */
export function onsetEnvelope(data: AudioData): Float32Array {
  if (data.sampleRate !== SAMPLE_RATE) {
    throw audioError('OMNI_AUDIO_SAMPLE_RATE', `Beat analysis runs at ${SAMPLE_RATE} Hz, got ${data.sampleRate} Hz.`);
  }
  const x = mono(data);
  const frames = Math.floor(x.length / HOP) + 1;
  const window = hann(FRAME);
  const fft = Fft.of(FRAME);
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  const bands = bandEdges();
  let prev = new Float64Array(bands.length - 1);
  let cur = new Float64Array(bands.length - 1);
  const env = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const start = f * HOP - FRAME / 2;
    for (let i = 0; i < FRAME; i++) {
      const j = start + i;
      re[i] = j >= 0 && j < x.length ? (x[j] as number) * (window[i] as number) : 0;
      im[i] = 0;
    }
    fft.forward(re, im);
    let flux = 0;
    for (let b = 0; b < bands.length - 1; b++) {
      let mag = 0;
      for (let k = bands[b] as number; k < (bands[b + 1] as number); k++) {
        mag += Math.sqrt((re[k] as number) ** 2 + (im[k] as number) ** 2);
      }
      const v = Math.log1p(100 * mag);
      cur[b] = v;
      const d = v - (prev[b] as number);
      if (d > 0) flux += d;
    }
    env[f] = flux;
    const t = prev;
    prev = cur;
    cur = t;
  }
  return env;
}

/** Bin edges of sixth-octave bands from 30 Hz to 16 kHz, each at least one bin wide. */
function bandEdges(): number[] {
  const binHz = SAMPLE_RATE / FRAME;
  const edges: number[] = [Math.max(1, Math.round(30 / binHz))];
  for (let k = 1; ; k++) {
    const hz = 30 * 2 ** (k / 6);
    if (hz > 16_000) break;
    const bin = Math.round(hz / binHz);
    if (bin > (edges[edges.length - 1] as number)) edges.push(bin);
  }
  return edges;
}

/** The fractional frame of the envelope's peak near frame f (parabolic interpolation over the highest of f's neighbors). */
function refine(env: ArrayLike<number>, f: number, reach: number): number {
  let best = f;
  for (let i = Math.max(1, f - reach); i <= Math.min(env.length - 2, f + reach); i++) {
    if ((env[i] as number) > (env[best] as number)) best = i;
  }
  if (best < 1 || best > env.length - 2) return best;
  const a = env[best - 1] as number;
  const b = env[best] as number;
  const c = env[best + 1] as number;
  const denom = a - 2 * b + c;
  return denom < 0 ? best + Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom)) : best;
}

/**
 * Seconds the envelope's peaks lead the onsets that cause them: the centered
 * 2048-sample window starts rising before the attack reaches its center.
 * Measured on click tracks at 92 to 140 BPM and added to every reported time.
 */
export const ONSET_LAG = 0.0125;

function movingStat(x: Float32Array, radius: number, stat: 'mean' | 'median'): Float32Array {
  const out = new Float32Array(x.length);
  const window: number[] = [];
  for (let i = 0; i < x.length; i++) {
    window.length = 0;
    for (let j = Math.max(0, i - radius); j <= Math.min(x.length - 1, i + radius); j++) window.push(x[j] as number);
    if (stat === 'mean') out[i] = window.reduce((a, b) => a + b, 0) / window.length;
    else {
      window.sort((a, b) => a - b);
      out[i] = window[window.length >> 1] as number;
    }
  }
  return out;
}

/** Onset frames: local maxima above a moving median plus 0.5 of the moving mean, at least 50 ms apart. */
export function pickOnsets(env: Float32Array): number[] {
  const radius = Math.round(0.1 * ENVELOPE_RATE);
  const median = movingStat(env, radius, 'median');
  const mean = movingStat(env, radius, 'mean');
  let max = 0;
  for (const v of env) if (v > max) max = v;
  const floor = 0.05 * max;
  const gap = Math.round(0.05 * ENVELOPE_RATE);
  const out: number[] = [];
  for (let i = 1; i < env.length - 1; i++) {
    const v = env[i] as number;
    if (v <= (env[i - 1] as number) || v < (env[i + 1] as number)) continue;
    if (v < (median[i] as number) + 0.5 * (mean[i] as number) || v < floor) continue;
    const last = out[out.length - 1];
    if (last !== undefined && i - last < gap) {
      if (v > (env[last] as number)) out[out.length - 1] = i;
      continue;
    }
    out.push(i);
  }
  return out;
}

/** The envelope with its local mean removed, half-wave rectified and scaled to unit deviation. */
function normalizedEnvelope(env: Float32Array): Float64Array {
  const mean = movingStat(env, Math.round(0.5 * ENVELOPE_RATE), 'mean');
  const out = new Float64Array(env.length);
  let sum = 0;
  for (let i = 0; i < env.length; i++) {
    const v = Math.max(0, (env[i] as number) - (mean[i] as number));
    out[i] = v;
    sum += v * v;
  }
  const sd = Math.sqrt(sum / Math.max(1, env.length)) || 1;
  for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) / sd;
  return out;
}

/** Tempo period in frames (fractional) from the weighted autocorrelation of the envelope. */
export function tempoPeriod(o: Float64Array, options: BeatOptions = {}): number {
  const [lowBpm, highBpm] = options.tempoRange ?? [50, 220];
  const preferred = options.preferredTempo ?? 120;
  const spread = options.tempoSpread ?? 1.4;
  const minLag = Math.max(2, Math.floor((60 * ENVELOPE_RATE) / highBpm));
  const maxLag = Math.min(o.length - 2, Math.ceil((60 * ENVELOPE_RATE) / lowBpm));
  if (maxLag <= minLag + 1) {
    throw audioError(
      'OMNI_AUDIO_BAD_ANALYSIS',
      'The signal is too short to estimate a tempo; analyze a few seconds or more.',
    );
  }
  const center = (60 * ENVELOPE_RATE) / preferred;
  const score = new Float64Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let r = 0;
    for (let i = lag; i < o.length; i++) r += (o[i] as number) * (o[i - lag] as number);
    r /= o.length - lag;
    const w = Math.exp(-0.5 * (Math.log2(lag / center) / spread) ** 2);
    score[lag] = r * w;
  }
  let best = minLag;
  for (let lag = minLag; lag <= maxLag; lag++) if ((score[lag] as number) > (score[best] as number)) best = lag;
  // Parabolic interpolation around the peak.
  const a = score[best - 1] as number;
  const b = score[best] as number;
  const c = score[best + 1] as number;
  const denom = a - 2 * b + c;
  const shift = denom < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom)) : 0;
  return best + shift;
}

/** Beat frames by dynamic programming over the envelope for a period (frames). */
export function trackBeats(o: Float64Array, period: number, tightness = 100): number[] {
  const n = o.length;
  const score = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  const lo = Math.max(1, Math.round(period / 2));
  const hi = Math.round(period * 2);
  for (let t = 0; t < n; t++) {
    let best = 0;
    let from = -1;
    for (let d = lo; d <= hi; d++) {
      const p = t - d;
      if (p < 0) break;
      const penalty = -tightness * Math.log(d / period) ** 2;
      const v = (score[p] as number) + penalty;
      if (from === -1 || v > best) {
        best = v;
        from = p;
      }
    }
    score[t] = (o[t] as number) + (from === -1 ? 0 : best);
    back[t] = from;
  }
  // The last beat: the best score in the final period.
  let last = Math.max(0, n - 1);
  for (let t = Math.max(0, n - Math.ceil(period)); t < n; t++)
    if ((score[t] as number) > (score[last] as number)) last = t;
  const beats: number[] = [];
  for (let t = last; t >= 0; t = back[t] as number) beats.push(t);
  beats.reverse();
  return beats;
}

/** Detect onsets, tempo and beats in 48 kHz audio. */
export function detectBeats(data: AudioData, options: BeatOptions = {}): BeatAnalysis {
  const frames = data.channels[0]?.length ?? 0;
  if (frames < 2 * FRAME) {
    throw audioError('OMNI_AUDIO_BAD_ANALYSIS', `Beat analysis needs at least ${2 * FRAME} samples, got ${frames}.`);
  }
  const envelope = onsetEnvelope(data);
  const o = normalizedEnvelope(envelope);
  const period = tempoPeriod(o, options);
  const onsetFrames = pickOnsets(envelope);
  // Beats the tracker extends into silence before the first or after the last onset are dropped.
  const first = (onsetFrames[0] ?? 0) - period / 2;
  const last = (onsetFrames[onsetFrames.length - 1] ?? envelope.length) + period / 2;
  const reach = Math.max(1, Math.round(period / 8));
  const beatFrames = trackBeats(o, period, options.tightness ?? 100)
    .filter((f) => f >= first && f <= last)
    .map((f) => refine(envelope, f, reach));
  const duration = frames / SAMPLE_RATE;
  const toSeconds = (f: number): number =>
    Math.min(duration, Math.round(((f * HOP) / SAMPLE_RATE + ONSET_LAG) * 1e6) / 1e6);
  return {
    tempo: (60 * ENVELOPE_RATE) / period,
    period: period / ENVELOPE_RATE,
    beats: beatFrames.map(toSeconds),
    onsets: onsetFrames.map((f) => toSeconds(refine(envelope, f, 0))),
    envelope,
  };
}
