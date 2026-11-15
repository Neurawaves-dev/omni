/**
 * The async twin of core's checkProperty (packages/core/test/property.ts):
 * at least 200 runs, and a failure starts with the seed and path; rerun one
 * case with OMNI_FC_SEED and OMNI_FC_PATH.
 */
import fc from 'fast-check';
import { MIN_RUNS } from '../../core/test/property.ts';

export async function checkAsyncProperty<Ts>(
  property: fc.IAsyncProperty<Ts>,
  params: fc.Parameters<Ts> = {},
): Promise<void> {
  const envSeed = process.env.OMNI_FC_SEED;
  const envPath = process.env.OMNI_FC_PATH;
  const details = await fc.check(property, {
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
