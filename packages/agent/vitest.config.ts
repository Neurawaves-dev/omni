import { mergeConfig } from 'vitest/config';
import shared from '../../vitest.shared.ts';

// CLI tests spawn `omni render`, which loads CanvasKit and runs ffmpeg.
export default mergeConfig(shared, {
  test: {
    testTimeout: 180_000,
  },
});
