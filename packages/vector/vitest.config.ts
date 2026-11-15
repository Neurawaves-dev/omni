import { mergeConfig } from 'vitest/config';
import shared from '../../vitest.shared.ts';

// Vector tests load CanvasKit (about 10 MB of WASM) and render frames, so they get more time;
// the shared config caps Vitest at 2 workers.
export default mergeConfig(shared, {
  test: {
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
