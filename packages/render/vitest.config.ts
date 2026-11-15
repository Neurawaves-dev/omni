import { mergeConfig } from 'vitest/config';
import shared from '../../vitest.shared.ts';

// Render tests load CanvasKit (about 10 MB of WASM) and spawn ffmpeg, so they
// run in forked processes with the shared cap of 2 workers, and get more time.
export default mergeConfig(shared, {
  test: {
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
