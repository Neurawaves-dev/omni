import { mergeConfig } from 'vitest/config';
import shared from '../../vitest.shared.ts';

// The speech entry's tests load @omni/speech (and through it CanvasKit's text
// stack), so they get more time. mergeConfig appends arrays, so this adds the
// speech entry's tests to the shared src and test globs.
export default mergeConfig(shared, {
  test: {
    include: ['speech/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
