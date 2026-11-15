import { mergeConfig } from 'vitest/config';
import shared from '../../vitest.shared.ts';

// Speech tests synthesize formant audio, load CanvasKit for the captions node
// and run a local mock of the Neurawaves API plus ffmpeg, so they get more
// time. mergeConfig appends arrays, so this adds the Node entry's tests.
export default mergeConfig(shared, {
  test: {
    include: ['node/**/*.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
