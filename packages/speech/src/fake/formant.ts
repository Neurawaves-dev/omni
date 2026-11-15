/**
 * The fake voice's formant synthesizer, built from @omni/audio's polyBLEP
 * oscillator, seeded noise and state variable filters, the same way T6's
 * examples/spine/make-voice.ts makes its voice line, generalized to any text.
 * A plan of timed phones becomes mono samples: a glottal saw with breath and
 * jitter through three formant band-passes for voiced sounds, high-passed
 * noise for fricatives and stop bursts, a falling pitch per sentence with an
 * accent on each word. It is synthesis, not anyone's voice. Pure and
 * deterministic: the same plan, rate and seed give the same samples.
 */
import { Noise, Oscillator, Svf } from '@omni/audio';
import { rng } from '@omni/core';
import type { Formants, Phone } from './phones.ts';

/** A phone placed in time, in seconds. `closure` is the silent share of a stop (0 at a word start). */
export type TimedPhone = Phone & { start: number; end: number; word: number; closure: number };

export type VoiceShape = {
  /** Base pitch in Hz. */
  pitch: number;
  /** Multiplier for formant frequencies (timbre). */
  formants: number;
};

/** Pitch targets per sentence: where each sentence starts and ends, and which words are questions. */
export type Prosody = {
  sentences: { start: number; end: number; question: boolean }[];
  /** Start time of each word, for the accent on its first vowel. */
  wordStarts: number[];
};

const BANDWIDTHS: Formants = [90, 110, 160];
const FORMANT_GAINS: Formants = [1, 0.5, 0.25];
const CONTROL_EVERY = 8;

function pitchAt(t: number, shape: VoiceShape, prosody: Prosody, sentence: number, word: number): number {
  const s = prosody.sentences[sentence];
  let f = shape.pitch;
  if (s !== undefined && s.end > s.start) {
    const u = Math.min(1, Math.max(0, (t - s.start) / (s.end - s.start)));
    f *= 1.12 - 0.24 * u;
    if (s.question && u > 0.75) f *= 1 + 0.9 * (u - 0.75);
  }
  const ws = prosody.wordStarts[word];
  if (ws !== undefined) f *= 1 + 0.07 * Math.exp(-(((t - ws - 0.06) / 0.08) ** 2));
  return f * (1 + 0.006 * Math.sin(2 * Math.PI * 5.5 * t));
}

/** Render timed phones to mono samples at `rate`, peaking at -3 dBFS. */
export function renderPhones(
  phones: readonly TimedPhone[],
  prosody: Prosody,
  duration: number,
  rate: number,
  shape: VoiceShape,
  seed: number,
  key: string,
): Float32Array {
  const n = Math.max(0, Math.round(duration * rate));
  const out = new Float32Array(n);
  if (phones.length === 0 || n === 0) return out;
  const glottis = new Oscillator('saw');
  const breath = new Noise('white', rng(seed, 'speech/fake', `${key}:breath`));
  const hissNoise = new Noise('white', rng(seed, 'speech/fake', `${key}:hiss`));
  const jitter = rng(seed, 'speech/fake', `${key}:jitter`);
  const filters = [new Svf('bandpass'), new Svf('bandpass'), new Svf('bandpass')];
  const hiss = new Svf('highpass');
  const smooth = Math.exp(-1 / (0.01 * rate));
  // Levels rise in about 6 ms and fall in about 4 ms, so words end crisply.
  const rise = Math.exp(-1 / (0.006 * rate));
  const fall = Math.exp(-1 / (0.004 * rate));
  const f: Formants = [500 * shape.formants, 1500 * shape.formants, 2500 * shape.formants];
  let voiced = 0;
  let noisy = 0;
  let cutoff = 3000;
  let tilt = 0;
  let wobble = 0;
  let index = 0;
  let sentence = 0;
  const q: Formants = [1, 1, 1];
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    while (index < phones.length - 1 && t >= (phones[index] as TimedPhone).end) index++;
    while (sentence < prosody.sentences.length - 1 && t >= (prosody.sentences[sentence]?.end ?? 0)) sentence++;
    const p = phones[index] as TimedPhone;
    const inside = t >= p.start && t < p.end;
    const u = p.end > p.start ? (t - p.start) / (p.end - p.start) : 0;
    let targetVoiced = 0;
    let targetNoise = 0;
    if (inside) {
      if (p.kind === 'vowel') targetVoiced = 1;
      else if (p.kind === 'schwa') targetVoiced = 0.8;
      else if (p.kind === 'approx') targetVoiced = 0.6;
      else if (p.kind === 'nasal') targetVoiced = 0.35;
      else if (p.kind === 'fric') targetNoise = 0.22;
      else if (p.kind === 'stop') targetNoise = u >= p.closure ? 0.3 : 0;
    }
    voiced = targetVoiced + (targetVoiced > voiced ? rise : fall) * (voiced - targetVoiced);
    noisy = targetNoise + (targetNoise > noisy ? rise : fall) * (noisy - targetNoise);
    if (i % CONTROL_EVERY === 0) {
      for (let k = 0; k < 3; k++) {
        const target = (p.f[k] as number) * shape.formants;
        f[k] = target + smooth ** CONTROL_EVERY * ((f[k] as number) - target);
        q[k] = (f[k] as number) / (BANDWIDTHS[k] as number);
        (filters[k] as Svf).set(f[k] as number, q[k] as number, rate);
      }
      if (p.hiss > 0) cutoff = p.hiss + smooth ** CONTROL_EVERY * (cutoff - p.hiss);
      hiss.set(cutoff, 0.9, rate);
      if (i % 64 === 0) wobble = 0.9 * wobble + 0.1 * (jitter.next() - 0.5) * 0.02;
    }
    const src = glottis.next(pitchAt(t, shape, prosody, sentence, p.word) * (1 + wobble), rate) + 0.04 * breath.next();
    tilt = src + 0.82 * (tilt - src);
    let vox = 0;
    const nasalDamp = p.kind === 'nasal' ? 0.3 : 1;
    for (let k = 0; k < 3; k++) {
      vox +=
        ((filters[k] as Svf).process(tilt) / (q[k] as number)) *
        (FORMANT_GAINS[k] as number) *
        (k === 0 ? 1 : nasalDamp);
    }
    out[i] = 6 * vox * voiced + hiss.process(hissNoise.next()) * noisy;
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i] as number));
  const g = peak > 0 ? 10 ** (-3 / 20) / peak : 0;
  for (let i = 0; i < n; i++) out[i] = (out[i] as number) * g;
  return out;
}
