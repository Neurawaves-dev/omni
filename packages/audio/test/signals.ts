/** A mixed synth track for loudness and speed tests: drums, bass, chords and effects through a reverb. */
import type { AudioData } from '../src/buffer.ts';
import { audioGraph, bus, compressor, reverb, synth } from '../src/graph/builders.ts';
import type { AudioGraph, SynthRecipe } from '../src/graph/types.ts';
import { mix } from '../src/mix/mix.ts';

const KICK: SynthRecipe = {
  duration: 0.3,
  layers: [
    {
      source: {
        type: 'osc',
        wave: 'sine',
        freq: {
          points: [
            [0, 150],
            [0.12, 48],
          ],
          shape: 'exponential',
        },
      },
      env: { attack: 0.001, decay: 0.3, sustain: 0, release: 0.02 },
    },
  ],
};
const HAT: SynthRecipe = {
  duration: 0.04,
  gain: -10,
  layers: [
    {
      source: { type: 'noise', color: 'white' },
      filter: { type: 'highpass', cutoff: 7000 },
      env: { attack: 0.001, decay: 0.04, sustain: 0, release: 0.01 },
    },
  ],
};
const BASS: SynthRecipe = {
  duration: 0.4,
  note: 36,
  gain: -6,
  layers: [
    {
      source: { type: 'osc', wave: 'saw', freq: 65.41 },
      filter: { type: 'lowpass', cutoff: 700, q: 1.4, keytrack: 0.5 },
      env: { attack: 0.004, decay: 0.15, sustain: 0.7, release: 0.08 },
    },
  ],
};
const PAD: SynthRecipe = {
  duration: 1.9,
  note: 60,
  gain: -16,
  layers: [
    {
      source: { type: 'osc', wave: 'saw', freq: 261.63, detune: -7 },
      filter: { type: 'lowpass', cutoff: 1800 },
      env: { attack: 0.3, decay: 0.5, sustain: 0.6, release: 0.4 },
    },
    {
      source: { type: 'osc', wave: 'saw', freq: 261.63, detune: 7 },
      pan: 0.4,
      filter: { type: 'lowpass', cutoff: 1800 },
      env: { attack: 0.3, decay: 0.5, sustain: 0.6, release: 0.4 },
    },
  ],
};

/** The graph of the synth track: 120 BPM, `seconds` long. */
export function synthTrackGraph(seconds = 10): AudioGraph {
  const beats = Math.floor(seconds * 2);
  const at = (b: number) => b * 0.5;
  const chords = [57, 53, 60, 55];
  return audioGraph({
    nodes: [
      synth({ id: 'kick', recipe: KICK, notes: Array.from({ length: beats }, (_, b) => ({ at: at(b) })) }),
      synth({ id: 'hat', recipe: HAT, notes: Array.from({ length: beats * 2 }, (_, i) => ({ at: i * 0.25 + 0.125 })) }),
      synth({
        id: 'bass',
        recipe: BASS,
        notes: Array.from({ length: beats }, (_, b) => ({
          at: at(b),
          note: 33 + ([0, 0, 5, 7][b % 4] as number),
          duration: 0.35,
        })),
      }),
      synth({
        id: 'pad',
        recipe: PAD,
        notes: Array.from({ length: Math.ceil(beats / 4) }, (_, i) => i).flatMap((bar) =>
          [0, 4, 7].map((step) => ({ at: bar * 2, note: (chords[bar % 4] as number) + step, duration: 1.9 })),
        ),
      }),
      synth({ id: 'chime', recipe: 'chime', start: 2, gain: -8 }),
      synth({ id: 'whoosh', recipe: 'whoosh', start: Math.max(0, seconds - 4), gain: -6 }),
      synth({ id: 'pop', recipe: 'pop', start: 1.25, gain: -6 }),
      reverb({ id: 'room', inputs: ['pad', 'chime', 'pop'], decay: 1.4, mix: 0.25 }),
      compressor({ id: 'glue', inputs: ['kick', 'bass', 'hat', 'room', 'whoosh'], threshold: -16, ratio: 2 }),
      bus({ id: 'master', inputs: ['glue'] }),
    ],
    output: 'master',
  });
}

/** The synth track mixed (limiter on, no normalization). */
export function synthTrack(seconds = 10): AudioData {
  return mix(synthTrackGraph(seconds), { duration: seconds, measure: false }).audio;
}
