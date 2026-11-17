/**
 * The film's music, synthesized with @omni/audio and nothing else: a pad, a plucked arpeggio, a bass and a soft hat
 * over four chords (A minor, F, C, G) at 96 BPM, two bars to a chord. No sample, no recording, no outside file.
 * `notes(total)` lists every note for a film of `total` seconds; `audio.ts` puts them in the mix and ducks the bed
 * under the voice.
 */
import type { SynthRecipe } from '@omni/audio';

export const BPM = 96;
export const BEAT = 60 / BPM;
export const BAR = 4 * BEAT;

const exp = (points: [number, number][]) => ({ points, shape: 'exponential' as const });

/** A warm pad: two slightly detuned saws through a slow lowpass. The note is set per note, not here. */
export const PAD: SynthRecipe = {
  duration: 5,
  note: 57,
  gain: -8,
  layers: [-7, 7].map((detune, i) => ({
    source: { type: 'osc' as const, wave: 'saw' as const, freq: 220, detune },
    pan: i === 0 ? -0.4 : 0.4,
    filter: {
      type: 'lowpass' as const,
      cutoff: exp([
        [0, 500],
        [2.2, 1300],
        [5, 700],
      ]),
      q: 0.8,
    },
    env: { attack: 1.1, decay: 0.6, sustain: 0.75, release: 1.5, curve: 'linear' as const },
  })),
};

/** A pluck: a triangle and a sine an octave up, a short exponential decay. */
export const PLUCK: SynthRecipe = {
  duration: 0.5,
  note: 69,
  gain: -4,
  layers: [
    {
      source: { type: 'osc', wave: 'triangle', freq: 440 },
      filter: {
        type: 'lowpass',
        cutoff: exp([
          [0, 3200],
          [0.3, 900],
        ]),
        q: 0.7,
      },
      env: { attack: 0.004, decay: 0.42, sustain: 0, release: 0.08 },
    },
    {
      source: { type: 'osc', wave: 'sine', freq: 880 },
      gain: -9,
      env: { attack: 0.003, decay: 0.22, sustain: 0, release: 0.05 },
    },
  ],
};

/** A round bass: a sine with a little second harmonic. */
export const BASS: SynthRecipe = {
  duration: 1.1,
  note: 45,
  gain: -3,
  layers: [
    {
      source: { type: 'osc', wave: 'sine', freq: 110 },
      env: { attack: 0.012, decay: 0.8, sustain: 0.35, release: 0.25 },
    },
    {
      source: { type: 'osc', wave: 'triangle', freq: 220 },
      gain: -10,
      env: { attack: 0.01, decay: 0.3, sustain: 0, release: 0.1 },
    },
  ],
};

/** A hat: a burst of high noise, very short. */
export const HAT: SynthRecipe = {
  duration: 0.08,
  gain: -6,
  layers: [
    {
      source: { type: 'noise', color: 'white' },
      filter: { type: 'highpass', cutoff: 7000 },
      env: { attack: 0.001, decay: 0.05, sustain: 0, release: 0.02 },
    },
  ],
};

/** Chord tones as MIDI notes: the pad's three notes, and the bass. */
const CHORDS = [
  { pad: [57, 60, 64], bass: 45 }, // A minor
  { pad: [53, 57, 60], bass: 41 }, // F
  { pad: [55, 60, 64], bass: 48 }, // C
  { pad: [55, 59, 62], bass: 43 }, // G
] as const;
const CHORD_SECONDS = 2 * BAR;

type Note = { at: number; note?: number; duration?: number; velocity?: number };

export type Score = { pad: Note[]; pluck: Note[]; bass: Note[]; hat: Note[] };

/**
 * Every note of the score for `total` seconds. The pad and the bass run from the start; the arpeggio joins at
 * `arpeggioFrom`, and the hat at `hatFrom`, so the bed grows as the film does.
 */
export function notes(total: number, o: { arpeggioFrom: number; hatFrom: number }): Score {
  const score: Score = { pad: [], pluck: [], bass: [], hat: [] };
  for (let t = 0, i = 0; t < total; t += CHORD_SECONDS, i++) {
    const chord = CHORDS[i % CHORDS.length] as (typeof CHORDS)[number];
    for (const note of chord.pad) score.pad.push({ at: t, note, duration: CHORD_SECONDS + 0.4 });
    for (let b = 0; b < 4; b++) {
      const at = t + b * 2 * BEAT;
      if (at < total) score.bass.push({ at, note: chord.bass, duration: BEAT * 1.6, velocity: b % 2 === 0 ? 1 : 0.7 });
    }
    // Eighth-note arpeggio up and down the chord, an octave above the pad.
    const tones = [...chord.pad, chord.pad[1] + 12, chord.pad[2] + 12, chord.pad[1] + 12, chord.pad[2], chord.pad[1]];
    const steps = Math.round(CHORD_SECONDS / (BEAT / 2));
    for (let s = 0; s < steps; s++) {
      const at = t + (s * BEAT) / 2;
      if (at >= total) break;
      if (at >= o.arpeggioFrom) {
        score.pluck.push({
          at,
          note: (tones[s % tones.length] as number) + 12,
          velocity: s % 2 === 0 ? 0.9 : 0.55,
        });
      }
      if (at >= o.hatFrom && s % 2 === 1) score.hat.push({ at, velocity: 0.6 });
    }
  }
  return score;
}
