import { fileURLToPath } from 'node:url';
import { mergeConfig } from 'vitest/config';
import shared from '../vitest.shared.ts';

// Runs from the repo root so the tests of the hook scripts (scripts/hooks)
// and of the power and hook files (kiro/test) share one run. The scripts
// start `omni check` and `omni mcp` as child processes, which load CanvasKit.
export default mergeConfig(shared, {
  root: fileURLToPath(new URL('..', import.meta.url)),
  test: {
    include: ['kiro/test/**/*.test.ts', 'scripts/hooks/**/*.test.ts'],
    testTimeout: 60_000,
  },
});
