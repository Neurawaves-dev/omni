/**
 * The layout pass @omni/layout installs in core's registry. prepare builds
 * the static model once; each frame reads a snapshot of its inputs and
 * solves it, or reuses the solution of an earlier frame whose inputs hashed
 * the same (BLAKE3 of the snapshot), so static layouts solve once.
 */
import type { LayoutPass, LayoutReader, LayoutSolution, Plan, PreparedLayout } from '@omni/core';
import { buildModel, type LayoutModel } from './model.ts';
import type { LayoutReport } from './report.ts';
import { readSnapshot } from './snapshot.ts';
import { type FrameLayout, solveFrame } from './solve.ts';

export type LayoutSolutionWithReport = LayoutSolution & { report: LayoutReport };

/** Solutions kept per prepared composition. */
export const LAYOUT_CACHE_SIZE = 256;

export class PreparedModel implements PreparedLayout {
  readonly model: LayoutModel;
  readonly owns: ReadonlyMap<string, ReadonlySet<string>>;
  readonly #cache = new Map<string, FrameLayout>();
  /** Cache hits and misses since prepare (or the last clear). */
  hits = 0;
  misses = 0;

  constructor(model: LayoutModel) {
    this.model = model;
    this.owns = model.owns;
  }

  solve(reader: LayoutReader): LayoutSolutionWithReport {
    const snap = readSnapshot(this.model, reader);
    let found = this.#cache.get(snap.key);
    if (found === undefined) {
      this.misses++;
      found = solveFrame(this.model, snap);
      this.#cache.set(snap.key, found);
      if (this.#cache.size > LAYOUT_CACHE_SIZE) this.#cache.delete(this.#cache.keys().next().value as string);
    } else {
      this.hits++;
      this.#cache.delete(snap.key);
      this.#cache.set(snap.key, found);
    }
    return { values: found.values, report: { ...found.report, t: snap.t, frame: snap.frame } };
  }

  /** Forget cached solutions (for timing cold solves). */
  clear(): void {
    this.#cache.clear();
    this.hits = 0;
    this.misses = 0;
  }
}

export const LAYOUT_PASS: LayoutPass = {
  prepare(plan: Plan): PreparedLayout | null {
    const model = buildModel(plan);
    return model === null ? null : new PreparedModel(model);
  },
};
