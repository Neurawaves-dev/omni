import { mergeConfig } from 'vitest/config';
import shared from '../vitest.shared.ts';

// Golden tests render 1080p frames (CanvasKit in WASM), so they get more time.
export default mergeConfig(shared, {
  test: {
    testTimeout: 180_000,
  },
});
