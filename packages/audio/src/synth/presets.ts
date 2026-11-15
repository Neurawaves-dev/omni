/**
 * Sound-effect presets, each a JSON recipe. Every preset peaks near -6 dBFS
 * at gain 0, so they sit together before mixing.
 */
import type { SynthRecipe } from './recipe.ts';

export const PRESET_NAMES = [
  'whoosh',
  'swoosh',
  'pop',
  'click',
  'tick',
  'riser',
  'impact',
  'chime',
  'typing',
  'success',
  'error',
  'notification',
] as const;

export type PresetName = (typeof PRESET_NAMES)[number];

const exp = (points: [number, number][]) => ({ points, shape: 'exponential' as const });

export const PRESETS: Readonly<Record<PresetName, SynthRecipe>> = {
  /** Filtered pink noise that swells and sweeps up, then falls away. */
  whoosh: {
    duration: 0.65,
    gain: 2,
    layers: [
      {
        source: { type: 'noise', color: 'pink' },
        filter: {
          type: 'bandpass',
          cutoff: exp([
            [0, 250],
            [0.32, 2400],
            [0.7, 450],
          ]),
          q: 1.4,
        },
        env: { attack: 0.3, decay: 0.35, sustain: 0, release: 0.05 },
      },
      {
        source: { type: 'noise', color: 'white' },
        gain: -14,
        filter: {
          type: 'highpass',
          cutoff: exp([
            [0, 1500],
            [0.32, 5000],
            [0.7, 2000],
          ]),
          q: 0.8,
        },
        env: { attack: 0.3, decay: 0.3, sustain: 0, release: 0.05 },
      },
    ],
  },
  /** A shorter, brighter whoosh. */
  swoosh: {
    duration: 0.36,
    gain: -9.3,
    layers: [
      {
        source: { type: 'noise', color: 'white' },
        filter: {
          type: 'bandpass',
          cutoff: exp([
            [0, 600],
            [0.14, 7000],
            [0.4, 1800],
          ]),
          q: 2.2,
        },
        env: { attack: 0.14, decay: 0.22, sustain: 0, release: 0.04 },
      },
    ],
  },
  /** A round blip that drops in pitch. */
  pop: {
    duration: 0.11,
    gain: -6.4,
    layers: [
      {
        source: {
          type: 'osc',
          wave: 'sine',
          freq: exp([
            [0, 1100],
            [0.04, 320],
            [0.12, 240],
          ]),
        },
        env: { attack: 0.001, decay: 0.11, sustain: 0, release: 0.01 },
      },
      {
        source: { type: 'noise', color: 'white' },
        gain: -16,
        filter: { type: 'highpass', cutoff: 2500 },
        env: { attack: 0.0005, decay: 0.012, sustain: 0, release: 0.005 },
      },
    ],
  },
  /** A short bright click. */
  click: {
    duration: 0.012,
    gain: -3.4,
    layers: [
      {
        source: { type: 'noise', color: 'white' },
        filter: { type: 'bandpass', cutoff: 3800, q: 1.5 },
        env: { attack: 0.0003, decay: 0.012, sustain: 0, release: 0.004 },
      },
      {
        source: { type: 'osc', wave: 'sine', freq: 1900 },
        gain: -10,
        env: { attack: 0.0003, decay: 0.008, sustain: 0, release: 0.004 },
      },
    ],
  },
  /** A high, dry tick, like a clock. */
  tick: {
    duration: 0.035,
    gain: -4.9,
    layers: [
      {
        source: { type: 'osc', wave: 'triangle', freq: 2600 },
        env: { attack: 0.0005, decay: 0.035, sustain: 0, release: 0.005 },
      },
      {
        source: { type: 'noise', color: 'white' },
        gain: -18,
        filter: { type: 'highpass', cutoff: 5000 },
        env: { attack: 0.0003, decay: 0.006, sustain: 0, release: 0.003 },
      },
    ],
  },
  /** Two detuned saws and noise rising in pitch and brightness for two seconds. */
  riser: {
    duration: 2,
    gain: -16.6,
    layers: [
      {
        source: {
          type: 'osc',
          wave: 'saw',
          freq: exp([
            [0, 110],
            [2, 880],
          ]),
        },
        filter: {
          type: 'lowpass',
          cutoff: exp([
            [0, 300],
            [2, 9000],
          ]),
          q: 3,
        },
        env: { attack: 1.95, decay: 0.05, sustain: 0, release: 0.02, curve: 'linear' },
      },
      {
        source: {
          type: 'osc',
          wave: 'saw',
          freq: exp([
            [0, 110],
            [2, 880],
          ]),
          detune: 14,
        },
        gain: -3,
        pan: 0.3,
        filter: {
          type: 'lowpass',
          cutoff: exp([
            [0, 300],
            [2, 9000],
          ]),
          q: 3,
        },
        env: { attack: 1.95, decay: 0.05, sustain: 0, release: 0.02, curve: 'linear' },
      },
      {
        source: { type: 'noise', color: 'pink' },
        gain: -8,
        pan: -0.3,
        filter: {
          type: 'highpass',
          cutoff: exp([
            [0, 400],
            [2, 7000],
          ]),
        },
        env: { attack: 1.95, decay: 0.05, sustain: 0, release: 0.02, curve: 'linear' },
      },
    ],
  },
  /** A low thump with a falling pitch, a noise burst and a sub tail. */
  impact: {
    duration: 1.1,
    gain: -9.9,
    layers: [
      {
        source: {
          type: 'osc',
          wave: 'sine',
          freq: exp([
            [0, 140],
            [0.35, 42],
          ]),
        },
        env: { attack: 0.002, decay: 1.1, sustain: 0, release: 0.05 },
      },
      {
        source: { type: 'noise', color: 'pink' },
        gain: -6,
        filter: {
          type: 'lowpass',
          cutoff: exp([
            [0, 4000],
            [0.25, 250],
          ]),
        },
        env: { attack: 0.001, decay: 0.3, sustain: 0, release: 0.02 },
      },
      {
        source: { type: 'osc', wave: 'sine', freq: 55 },
        gain: -6,
        env: { attack: 0.005, decay: 0.8, sustain: 0, release: 0.05 },
      },
    ],
  },
  /** An FM bell with a long ring. */
  chime: {
    duration: 2,
    gain: -8.7,
    layers: [
      {
        source: {
          type: 'fm',
          freq: 1046.5,
          ratio: 3.5,
          index: exp([
            [0, 3.5],
            [1.6, 0.4],
          ]),
        },
        env: { attack: 0.002, decay: 2, sustain: 0, release: 0.05 },
      },
      {
        source: { type: 'osc', wave: 'sine', freq: 2093 },
        gain: -12,
        env: { attack: 0.002, decay: 0.6, sustain: 0, release: 0.05 },
      },
      {
        source: { type: 'osc', wave: 'sine', freq: 523.25 },
        gain: -14,
        env: { attack: 0.004, decay: 1.2, sustain: 0, release: 0.05 },
      },
    ],
  },
  /** Several soft key clicks with seeded timing and pitch. */
  typing: {
    duration: 0.015,
    gain: -6.8,
    repeat: { count: 7, interval: 0.085, jitter: 0.035, decay: -0.5, pitchJitter: 1.5 },
    layers: [
      {
        source: { type: 'noise', color: 'white' },
        filter: { type: 'bandpass', cutoff: 3200, q: 2, keytrack: 1 },
        env: { attack: 0.0003, decay: 0.015, sustain: 0, release: 0.004 },
      },
      {
        source: {
          type: 'osc',
          wave: 'sine',
          freq: exp([
            [0, 420],
            [0.02, 260],
          ]),
        },
        gain: -8,
        env: { attack: 0.0005, decay: 0.025, sustain: 0, release: 0.005 },
      },
      {
        source: { type: 'noise', color: 'white' },
        gain: -14,
        filter: { type: 'highpass', cutoff: 7000 },
        env: { attack: 0.0002, decay: 0.004, sustain: 0, release: 0.002 },
      },
    ],
  },
  /** A rising major arpeggio (C, E, G) with a bright top. */
  success: {
    duration: 0.35,
    gain: -8.5,
    layers: [
      {
        source: { type: 'osc', wave: 'triangle', freq: 523.25 },
        env: { attack: 0.004, decay: 0.35, sustain: 0, release: 0.05 },
      },
      {
        source: { type: 'osc', wave: 'triangle', freq: 659.25 },
        delay: 0.09,
        env: { attack: 0.004, decay: 0.35, sustain: 0, release: 0.05 },
      },
      {
        source: { type: 'osc', wave: 'triangle', freq: 783.99 },
        delay: 0.18,
        env: { attack: 0.004, decay: 0.5, sustain: 0, release: 0.05 },
      },
      {
        source: { type: 'osc', wave: 'sine', freq: 1046.5 },
        delay: 0.18,
        gain: -10,
        env: { attack: 0.004, decay: 0.4, sustain: 0, release: 0.05 },
      },
    ],
  },
  /** Two buzzy falling notes. */
  error: {
    duration: 0.14,
    gain: -7.3,
    layers: [
      {
        source: { type: 'osc', wave: 'square', freq: 311.13 },
        filter: { type: 'lowpass', cutoff: 1800, q: 0.8 },
        env: { attack: 0.004, decay: 0.05, sustain: 0.6, release: 0.06 },
      },
      {
        source: { type: 'osc', wave: 'square', freq: 233.08 },
        delay: 0.17,
        filter: { type: 'lowpass', cutoff: 1800, q: 0.8 },
        env: { attack: 0.004, decay: 0.05, sustain: 0.6, release: 0.08 },
      },
    ],
  },
  /** A two-tone FM ping. */
  notification: {
    duration: 0.45,
    gain: -8.1,
    layers: [
      {
        source: {
          type: 'fm',
          freq: 880,
          ratio: 2,
          index: exp([
            [0, 1.2],
            [0.5, 0.2],
          ]),
        },
        env: { attack: 0.003, decay: 0.45, sustain: 0, release: 0.05 },
      },
      {
        source: {
          type: 'fm',
          freq: 1318.5,
          ratio: 2,
          index: exp([
            [0, 1],
            [0.6, 0.1],
          ]),
        },
        delay: 0.11,
        env: { attack: 0.003, decay: 0.6, sustain: 0, release: 0.05 },
      },
    ],
  },
};

/** True for a known preset name. */
export function isPresetName(name: string): name is PresetName {
  return (PRESET_NAMES as readonly string[]).includes(name);
}
