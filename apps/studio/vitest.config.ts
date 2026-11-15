import { mergeConfig } from 'vitest/config';
import shared from '../../vitest.shared.ts';

// Each test file runs its own local Workers runtime (workerd); the shared config caps workers at 2.
export default mergeConfig(shared, {
  test: {
    globalSetup: ['test/setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
