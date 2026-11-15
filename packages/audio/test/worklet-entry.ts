/**
 * The AudioWorklet module as a page loads it (examples/browser/worklet.ts
 * does the same): importing it registers the processor. test/worklet-scope.ts
 * bundles this file into one script for the worklet tests.
 */
import '../src/worklet/register.ts';
