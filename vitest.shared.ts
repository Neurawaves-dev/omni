import { defineConfig } from 'vitest/config';

// Shared Vitest settings for every package. This machine has about 3 GB of
// free RAM, so tests never use more than 2 workers.
export default defineConfig({
  test: {
    maxWorkers: 2,
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    testTimeout: 30_000,
  },
});
