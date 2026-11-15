/**
 * Generates spine/assets/voice.wav, the voice line in the sound reference
 * scene: a formant-synthesized phrase, "Omni makes sound from code", made
 * from @omni/audio's oscillators, noise and filters. It is voice-like, not a
 * recording or a speech model, so it carries no one's voice. 24 kHz mono
 * 16-bit with seeded dither, so the bytes are the same on every run.
 *
 * Run: pnpm -F @omni/examples make:voice
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { encodeWav, Noise, Oscillator, Svf, type VoiceWord } from '@omni/audio';
import { rng } from '@omni/core';

export const VOICE_PATH = fileURLToPath(new URL('./assets/voice.wav', import.meta.url));
export const VOICE_RATE = 24_000;
export const VOICE_TEXT = 'Omni makes sound from code';

/** Word timings in seconds from the start of the clip, as a speech provider would return them. */
export const VOICE_WORDS: VoiceWord[] = [
  { text: 'Omni', start: 0.1, end: 0.62 },
  { text: 'makes', start: 0.7, end: 1.14 },
  { text: 'sound', start: 1.22, end: 1.74 },
  { text: 'from', start: 1.82, end: 2.18 },
  { text: 'code', start: 2.28, end: 2.82 },
];

type Formants = [number, number, number];
type Segment = {
  start: number;
  end: number;
  /** voiced: vowel or approximant; nasal; fricative or burst: noise only; gap: silence. */
  kind: 'voiced' | 'nasal' | 'noise' | 'gap';
  /** Formants at the start and (for diphthongs) the end. */
  from?: Formants;
  to?: Formants;
  amp?: number;
  /** Noise color for fricatives and bursts: the high-pass cutoff in Hz. */
  hiss?: number;
};

const V = {
  o: [570, 840, 2410],
  i: [280, 2250, 2900],
  e: [480, 1900, 2600],
  a: [750, 1200, 2500],
  u: [350, 800, 2400],
  uh: [640, 1190, 2390],
  oh: [450, 800, 2830],
  r: [350, 1100, 1700],
  m: [250, 1100, 2300],
  n: [250, 1700, 2600],
} satisfies Record<string, Formants>;

const SEGMENTS: Segment[] = [
  { start: 0.1, end: 0.3, kind: 'voiced', from: V.o, amp: 1 },
  { start: 0.3, end: 0.36, kind: 'nasal', from: V.m, amp: 0.35 },
  { start: 0.36, end: 0.41, kind: 'nasal', from: V.n, amp: 0.35 },
  { start: 0.41, end: 0.62, kind: 'voiced', from: V.i, amp: 0.85 },
  { start: 0.7, end: 0.76, kind: 'nasal', from: V.m, amp: 0.35 },
  { start: 0.76, end: 1.0, kind: 'voiced', from: V.e, to: V.i, amp: 0.95 },
  { start: 1.0, end: 1.04, kind: 'gap' },
  { start: 1.04, end: 1.06, kind: 'noise', hiss: 2500, amp: 0.35 },
  { start: 1.06, end: 1.14, kind: 'noise', hiss: 4500, amp: 0.22 },
  { start: 1.22, end: 1.32, kind: 'noise', hiss: 4500, amp: 0.22 },
  { start: 1.32, end: 1.62, kind: 'voiced', from: V.a, to: V.u, amp: 1 },
  { start: 1.62, end: 1.68, kind: 'nasal', from: V.n, amp: 0.35 },
  { start: 1.68, end: 1.72, kind: 'gap' },
  { start: 1.72, end: 1.74, kind: 'noise', hiss: 3000, amp: 0.2 },
  { start: 1.82, end: 1.9, kind: 'noise', hiss: 1800, amp: 0.12 },
  { start: 1.9, end: 1.95, kind: 'voiced', from: V.r, amp: 0.6 },
  { start: 1.95, end: 2.1, kind: 'voiced', from: V.uh, amp: 0.9 },
  { start: 2.1, end: 2.18, kind: 'nasal', from: V.m, amp: 0.35 },
  { start: 2.28, end: 2.32, kind: 'gap' },
  { start: 2.32, end: 2.35, kind: 'noise', hiss: 2200, amp: 0.35 },
  { start: 2.35, end: 2.7, kind: 'voiced', from: V.oh, to: V.u, amp: 1 },
  { start: 2.7, end: 2.76, kind: 'gap' },
  { start: 2.76, end: 2.8, kind: 'noise', hiss: 3000, amp: 0.2 },
];

const LENGTH = 3;
const BANDWIDTHS: Formants = [90, 110, 160];
const FORMANT_GAINS: Formants = [1, 0.5, 0.25];

/** Pitch in Hz at time t: a falling line with accents on "Om", "sound" and "code", plus vibrato. */
function pitch(t: number): number {
  const base = 175 - (50 * (t - 0.1)) / 2.7;
  const bump = (center: number, width: number, height: number) => height * Math.exp(-(((t - center) / width) ** 2));
  return (
    base * (1 + 0.006 * Math.sin(2 * Math.PI * 5.5 * t)) +
    bump(0.2, 0.08, 25) +
    bump(1.45, 0.1, 15) +
    bump(2.45, 0.1, 20)
  );
}

/** The voice line as mono samples at 24 kHz, peaking at -3 dBFS. */
export function voiceSamples(): Float32Array {
  const n = Math.round(LENGTH * VOICE_RATE);
  const out = new Float32Array(n);
  const glottis = new Oscillator('saw');
  const breath = new Noise('white', rng(7, 'examples/voice', 'breath'));
  const hissNoise = new Noise('white', rng(7, 'examples/voice', 'hiss'));
  const jitter = rng(7, 'examples/voice', 'jitter');
  const formants = [new Svf('bandpass'), new Svf('bandpass'), new Svf('bandpass')];
  const hiss = new Svf('highpass');
  // Smoothed controls: formant frequencies, voiced and noise levels, hiss cutoff (about 12 ms).
  const smooth = Math.exp(-1 / (0.012 * VOICE_RATE));
  const f: Formants = [500, 1500, 2500];
  let voiced = 0;
  let noisy = 0;
  let cutoff = 3000;
  let tilt = 0;
  let wobble = 0;
  let segment = 0;
  for (let i = 0; i < n; i++) {
    const t = i / VOICE_RATE;
    while (segment < SEGMENTS.length - 1 && t >= (SEGMENTS[segment] as Segment).end) segment++;
    const s = SEGMENTS[segment] as Segment;
    const inside = t >= s.start && t < s.end;
    const u = Math.min(1, Math.max(0, (t - s.start) / (s.end - s.start)));
    const targetVoiced = inside && (s.kind === 'voiced' || s.kind === 'nasal') ? (s.amp ?? 1) : 0;
    const targetNoise = inside && s.kind === 'noise' ? (s.amp ?? 0.2) : 0;
    if (s.from !== undefined) {
      const to = s.to ?? s.from;
      for (let k = 0; k < 3; k++) {
        const target = (s.from[k] as number) + ((to[k] as number) - (s.from[k] as number)) * u;
        f[k] = target + smooth * ((f[k] as number) - target);
      }
    }
    voiced = targetVoiced + smooth * (voiced - targetVoiced);
    noisy = targetNoise + smooth * (noisy - targetNoise);
    if (s.hiss !== undefined) cutoff = s.hiss + smooth * (cutoff - s.hiss);
    // Glottal source: a band-limited saw with a gentle tilt and a little breath and jitter.
    if (i % 64 === 0) wobble = 0.9 * wobble + 0.1 * (jitter.next() - 0.5) * 0.02;
    const src = glottis.next(pitch(t) * (1 + wobble), VOICE_RATE) + 0.04 * breath.next();
    tilt = src + 0.82 * (tilt - src);
    let vox = 0;
    const nasal = s.kind === 'nasal' ? 0.3 : 1;
    for (let k = 0; k < 3; k++) {
      const fk = f[k] as number;
      const q = fk / (BANDWIDTHS[k] as number);
      const filter = formants[k] as Svf;
      filter.set(fk, q, VOICE_RATE);
      vox += (filter.process(tilt) / q) * (FORMANT_GAINS[k] as number) * (k === 0 ? 1 : nasal);
    }
    hiss.set(cutoff, 0.9, VOICE_RATE);
    out[i] = 6 * vox * voiced + hiss.process(hissNoise.next()) * noisy;
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  const g = peak > 0 ? 10 ** (-3 / 20) / peak : 0;
  for (let i = 0; i < n; i++) out[i] = (out[i] as number) * g;
  return out;
}

/** The voice line as WAV bytes (24 kHz, mono, 16-bit, seeded dither). */
export function makeVoice(): Uint8Array {
  return encodeWav({ sampleRate: VOICE_RATE, channels: [voiceSamples()] }, { format: 's16', seed: 7 });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const wav = makeVoice();
  writeFileSync(VOICE_PATH, wav);
  process.stdout.write(`Wrote ${VOICE_PATH} (${wav.length} bytes)\n`);
}
