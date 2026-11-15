/**
 * Synth recipes: JSON descriptions of a sound as layers of oscillators,
 * noise and FM, each with an optional filter sweep and envelope. Presets are
 * recipes; synth nodes play a preset by name or an inline recipe.
 */
import { didYouMean, type OmniError } from '@omni/core';
import { SVF_TYPES, type SvfType } from '../dsp/svf.ts';
import { audioError } from '../errors.ts';
import { CURVE_SHAPES, type CurveSpec, ENVELOPE_CURVES, type EnvelopeSpec } from './envelope.ts';
import { NOISE_COLORS, type NoiseColor } from './noise.ts';
import { WAVES, type Wave } from './oscillator.ts';

/** A band-limited oscillator. `freq` is Hz at the recipe's base note (a value or a curve from the trigger). */
export type OscSource = {
  type: 'osc';
  wave: Wave;
  freq: CurveSpec;
  /** Pulse width 0..1 for "pulse". Default 0.5. */
  width?: number;
  /** Cents added to the frequency. */
  detune?: number;
  /** Start phase 0..1. Default 0. */
  phase?: number;
};

/** Seeded noise. */
export type NoiseSource = { type: 'noise'; color: NoiseColor };

/** Two-operator FM: a sine carrier at `freq` whose phase is modulated by a sine at freq * ratio, with depth `index`. */
export type FmSource = { type: 'fm'; freq: CurveSpec; ratio: number; index: CurveSpec };

export type LayerSource = OscSource | NoiseSource | FmSource;

/** A resonant filter on a layer. `cutoff` is Hz (a value or a curve from the trigger, for sweeps). */
export type FilterSpec = {
  type: SvfType;
  cutoff: CurveSpec;
  /** Resonance. Default 0.707. */
  q?: number;
  /** How much the cutoff follows the played note: 0 (fixed) to 1 (moves with pitch). Default 0. */
  keytrack?: number;
};

export type SynthLayer = {
  source: LayerSource;
  filter?: FilterSpec;
  /** Default: open for the gate with 2 ms attack and 10 ms release. */
  env?: EnvelopeSpec;
  /** dB. Default 0. */
  gain?: number;
  /** -1 (left) to 1 (right), constant power with 0 dB at the center. Default 0. */
  pan?: number;
  /** Seconds after the trigger before this layer starts. Default 0. */
  delay?: number;
};

/** Play the layers several times, for sounds such as typing. Jitter and pitch jitter are seeded. */
export type RepeatSpec = {
  count: number;
  /** Seconds between repeats. */
  interval: number;
  /** Up to this many seconds of random offset per repeat. Default 0. */
  jitter?: number;
  /** dB added per repeat (negative fades out). Default 0. */
  decay?: number;
  /** Up to this many semitones of random pitch change per repeat. Default 0. */
  pitchJitter?: number;
};

export type SynthRecipe = {
  /** Seconds the gate stays open; envelopes release after it. */
  duration: number;
  /** dB. Default 0. */
  gain?: number;
  /** MIDI note at which the frequencies are written. Notes transpose from it. Default 69 (A4). */
  note?: number;
  layers: SynthLayer[];
  repeat?: RepeatSpec;
};

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function checkCurve(value: unknown, path: string, issues: OmniError[], positive: boolean): void {
  const bad = (why: string) => issues.push(audioError('OMNI_AUDIO_BAD_RECIPE', why, { path }));
  if (finite(value)) {
    if (positive && value <= 0) bad('must be positive');
    return;
  }
  if (!isObject(value) || !Array.isArray(value.points) || value.points.length === 0) {
    bad('A curve is a number or { points: [[seconds, value], ...], shape? }.');
    return;
  }
  value.points.forEach((p: unknown, i: number) => {
    if (!Array.isArray(p) || p.length !== 2 || !finite(p[0]) || !finite(p[1]) || p[0] < 0) {
      issues.push(
        audioError('OMNI_AUDIO_BAD_RECIPE', 'A curve point is [seconds >= 0, value].', {
          path: `${path}.points[${i}]`,
        }),
      );
    } else if (positive && p[1] <= 0) {
      issues.push(audioError('OMNI_AUDIO_BAD_RECIPE', 'must be positive', { path: `${path}.points[${i}]` }));
    }
  });
  if (value.shape !== undefined && !(CURVE_SHAPES as readonly unknown[]).includes(value.shape)) {
    bad(`shape must be one of ${CURVE_SHAPES.join(', ')}.`);
  }
}

function checkEnum(value: unknown, allowed: readonly string[], what: string, path: string, issues: OmniError[]): void {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    issues.push(
      audioError(
        'OMNI_AUDIO_BAD_RECIPE',
        `${what} must be one of ${allowed.join(', ')}, got ${JSON.stringify(value)}.${typeof value === 'string' ? didYouMean(value, allowed) : ''}`,
        { path },
      ),
    );
  }
}

function checkNumber(
  value: unknown,
  path: string,
  issues: OmniError[],
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY,
): void {
  if (value === undefined) return;
  if (!finite(value) || value < min || value > max) {
    const range = `${min === Number.NEGATIVE_INFINITY ? '' : `>= ${min}`}${min !== Number.NEGATIVE_INFINITY && max !== Number.POSITIVE_INFINITY ? ' and ' : ''}${max === Number.POSITIVE_INFINITY ? '' : `<= ${max}`}`;
    issues.push(
      audioError(
        'OMNI_AUDIO_BAD_RECIPE',
        `must be a number${range ? ` ${range}` : ''}, got ${JSON.stringify(value)}.`,
        {
          path,
        },
      ),
    );
  }
}

/** Check a recipe; every problem is added to `issues` with its path. */
export function checkRecipe(recipe: unknown, path: string, issues: OmniError[]): void {
  if (!isObject(recipe)) {
    issues.push(audioError('OMNI_AUDIO_BAD_RECIPE', 'A recipe must be an object { duration, layers }.', { path }));
    return;
  }
  if (!finite(recipe.duration) || recipe.duration <= 0 || recipe.duration > 60) {
    issues.push(
      audioError('OMNI_AUDIO_BAD_RECIPE', 'duration must be seconds in (0, 60].', { path: `${path}.duration` }),
    );
  }
  checkNumber(recipe.gain, `${path}.gain`, issues, -120, 24);
  checkNumber(recipe.note, `${path}.note`, issues, 0, 127);
  if (!Array.isArray(recipe.layers) || recipe.layers.length === 0) {
    issues.push(audioError('OMNI_AUDIO_BAD_RECIPE', 'layers must be a non-empty array.', { path: `${path}.layers` }));
  } else {
    recipe.layers.forEach((layer: unknown, i: number) => {
      checkLayer(layer, `${path}.layers[${i}]`, issues);
    });
  }
  if (recipe.repeat !== undefined) {
    const r = recipe.repeat;
    const at = `${path}.repeat`;
    if (!isObject(r)) {
      issues.push(audioError('OMNI_AUDIO_BAD_RECIPE', 'repeat must be { count, interval }.', { path: at }));
    } else {
      if (!Number.isInteger(r.count) || (r.count as number) < 1 || (r.count as number) > 256) {
        issues.push(
          audioError('OMNI_AUDIO_BAD_RECIPE', 'repeat.count must be an integer in 1..256.', { path: `${at}.count` }),
        );
      }
      checkNumber(r.interval, `${at}.interval`, issues, 0, 60);
      if (r.interval === undefined) {
        issues.push(audioError('OMNI_AUDIO_BAD_RECIPE', 'repeat.interval is required.', { path: `${at}.interval` }));
      }
      checkNumber(r.jitter, `${at}.jitter`, issues, 0, 10);
      checkNumber(r.decay, `${at}.decay`, issues, -60, 12);
      checkNumber(r.pitchJitter, `${at}.pitchJitter`, issues, 0, 24);
    }
  }
}

function checkLayer(layer: unknown, path: string, issues: OmniError[]): void {
  if (!isObject(layer) || !isObject(layer.source)) {
    issues.push(audioError('OMNI_AUDIO_BAD_RECIPE', 'A layer must be { source, filter?, env? }.', { path }));
    return;
  }
  const s = layer.source;
  const at = `${path}.source`;
  checkEnum(s.type, ['osc', 'noise', 'fm'], 'source.type', `${at}.type`, issues);
  if (s.type === 'osc') {
    checkEnum(s.wave, WAVES, 'wave', `${at}.wave`, issues);
    checkCurve(s.freq, `${at}.freq`, issues, true);
    checkNumber(s.width, `${at}.width`, issues, 0, 1);
    checkNumber(s.detune, `${at}.detune`, issues, -2400, 2400);
    checkNumber(s.phase, `${at}.phase`, issues, 0, 1);
  } else if (s.type === 'noise') {
    checkEnum(s.color, NOISE_COLORS, 'color', `${at}.color`, issues);
  } else if (s.type === 'fm') {
    checkCurve(s.freq, `${at}.freq`, issues, true);
    checkNumber(s.ratio, `${at}.ratio`, issues, 0.001, 64);
    if (s.ratio === undefined)
      issues.push(audioError('OMNI_AUDIO_BAD_RECIPE', 'fm needs a ratio.', { path: `${at}.ratio` }));
    checkCurve(s.index, `${at}.index`, issues, false);
  }
  if (layer.filter !== undefined) {
    const f = layer.filter;
    const fp = `${path}.filter`;
    if (!isObject(f)) {
      issues.push(audioError('OMNI_AUDIO_BAD_RECIPE', 'filter must be { type, cutoff, q? }.', { path: fp }));
    } else {
      checkEnum(f.type, SVF_TYPES, 'filter.type', `${fp}.type`, issues);
      checkCurve(f.cutoff, `${fp}.cutoff`, issues, true);
      checkNumber(f.q, `${fp}.q`, issues, 0.1, 40);
      checkNumber(f.keytrack, `${fp}.keytrack`, issues, 0, 1);
    }
  }
  if (layer.env !== undefined) {
    const e = layer.env;
    const ep = `${path}.env`;
    if (!isObject(e)) {
      issues.push(
        audioError('OMNI_AUDIO_BAD_RECIPE', 'env must be { attack, decay, sustain, release }.', { path: ep }),
      );
    } else {
      for (const key of ['attack', 'decay', 'release'] as const) checkNumber(e[key], `${ep}.${key}`, issues, 0, 60);
      checkNumber(e.sustain, `${ep}.sustain`, issues, 0, 1);
      if (e.curve !== undefined) checkEnum(e.curve, ENVELOPE_CURVES, 'env.curve', `${ep}.curve`, issues);
    }
  }
  checkNumber(layer.gain, `${path}.gain`, issues, -120, 24);
  checkNumber(layer.pan, `${path}.pan`, issues, -1, 1);
  checkNumber(layer.delay, `${path}.delay`, issues, 0, 60);
}

/** Throw the first problem of a recipe (with all of them in details.issues), or return it typed. */
export function validRecipe(recipe: unknown, path = 'recipe'): SynthRecipe {
  const issues: OmniError[] = [];
  checkRecipe(recipe, path, issues);
  const first = issues[0];
  if (first !== undefined) {
    throw audioError('OMNI_AUDIO_BAD_RECIPE', first.message, {
      ...(first.path === undefined ? {} : { path: first.path }),
      details: { issues: issues.map((issue) => issue.toJSON()) },
    });
  }
  return recipe as SynthRecipe;
}

/** The type a recipe filter maps to (re-exported for builders). */
export type { SvfType };
