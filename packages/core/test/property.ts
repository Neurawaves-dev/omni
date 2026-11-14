import fc from 'fast-check';

/** Every property test runs at least this many cases (design section 23). */
export const MIN_RUNS = 200;

/**
 * Run a fast-check property with at least MIN_RUNS cases. On failure the error
 * starts with the seed and path; rerun one case with OMNI_FC_SEED and OMNI_FC_PATH.
 */
export function checkProperty<Ts>(property: fc.IProperty<Ts>, params: fc.Parameters<Ts> = {}): void {
  const envSeed = process.env.OMNI_FC_SEED;
  const envPath = process.env.OMNI_FC_PATH;
  const details = fc.check(property, {
    ...params,
    numRuns: Math.max(MIN_RUNS, params.numRuns ?? MIN_RUNS),
    ...(envSeed === undefined ? {} : { seed: Number(envSeed) }),
    ...(envPath === undefined ? {} : { path: envPath }),
  });
  if (details.failed) {
    const rerun = `OMNI_FC_SEED=${details.seed} OMNI_FC_PATH=${details.counterexamplePath ?? ''}`;
    throw new Error(`Property failed with seed ${details.seed} (rerun: ${rerun})\n${fc.defaultReportMessage(details)}`);
  }
  if (details.numRuns < MIN_RUNS && envPath === undefined) {
    throw new Error(`Property ran only ${details.numRuns} cases; at least ${MIN_RUNS} are required.`);
  }
}
