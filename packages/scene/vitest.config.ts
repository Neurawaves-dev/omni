import { mergeConfig } from 'vitest/config';
import shared from '../../vitest.shared.ts';

// The Node entry's tests load CanvasKit and fonts (text and captions), so they get more time.
// mergeConfig appends arrays, so this adds the Node and speech entries' tests.
export default mergeConfig(shared, {
  test: {
    include: ['node/**/*.test.ts', 'speech/**/*.test.ts'],
    testTimeout: 120_000,
  },
});
