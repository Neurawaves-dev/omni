/** Turning a recipe played at a time into triggers: one per repeat, with seeded jitter. */
import type { Rng } from '@omni/core';
import { dbToGain, SAMPLE_RATE } from '../constants.ts';
import type { SynthRecipe } from './recipe.ts';
import type { Trigger } from './voice.ts';

export type Play = {
  /** Absolute start in samples. */
  start: number;
  recipe: SynthRecipe;
  ratio: number;
  amplitude: number;
  gate: number;
};

/**
 * The triggers of one play of a recipe. `stream(key)` returns the random
 * stream for a key; keys are "repeat" for timing and pitch jitter, and
 * "r<repeat>/l<layer>" for each layer's noise.
 */
export function expandPlay(play: Play, stream: (key: string) => Rng): Trigger[] {
  const repeat = play.recipe.repeat;
  if (repeat === undefined) {
    return [{ ...play, stream: (layer) => stream(`r0/l${layer}`) }];
  }
  const jitterRng = stream('repeat');
  const out: Trigger[] = [];
  for (let r = 0; r < repeat.count; r++) {
    const jitter = repeat.jitter ? jitterRng.range(0, repeat.jitter) : 0;
    const pitch = repeat.pitchJitter ? jitterRng.range(-repeat.pitchJitter, repeat.pitchJitter) : 0;
    out.push({
      start: play.start + Math.round((r * repeat.interval + jitter) * SAMPLE_RATE),
      recipe: play.recipe,
      ratio: play.ratio * 2 ** (pitch / 12),
      amplitude: play.amplitude * dbToGain((repeat.decay ?? 0) * r),
      gate: play.gate,
      stream: (layer) => stream(`r${r}/l${layer}`),
    });
  }
  return out;
}
