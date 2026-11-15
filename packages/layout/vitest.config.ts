import { mergeConfig } from 'vitest/config';
import shared from '../../vitest.shared.ts';

// Layout tests measure text (CanvasKit and fonts load once per worker), so
// they get more time; the shared config caps Vitest at 2 workers.
export default mergeConfig(shared, {
  test: {
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
