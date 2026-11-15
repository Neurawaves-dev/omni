import { mergeConfig } from 'vitest/config';
import shared from '../../vitest.shared.ts';

// Audio tests render seconds of 48 kHz audio and run ffmpeg's loudness meter,
// so they get more time. mergeConfig appends arrays, so this adds the tests of
// the Node-only entry in node/ to the shared src/ and test/ globs.
export default mergeConfig(shared, {
  test: {
    include: ['node/**/*.test.ts'],
    testTimeout: 120_000,
  },
});
