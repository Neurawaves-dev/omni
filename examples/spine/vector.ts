/**
 * Reference scene for vector graphics (T9): morph, imported SVG, Lottie,
 * glow, mask reveal, transitions, an inline draw node with a runtime shader,
 * a LUT adjustment layer, vignette and grain. 10 s at 720p30. The scene
 * itself is in spine/vector-scene.ts; its assets come from
 * spine/make-vector.ts.
 *
 * Render: pnpm omni render examples/spine/vector.ts -o out/vector.mp4
 */
import { readFileSync } from 'node:fs';
import { VECTOR_ASSET_PATHS } from './make-vector.ts';
import { makeVectorScene } from './vector-scene.ts';

const read = (path: string): string => readFileSync(path, 'utf8');

export default makeVectorScene({
  svg: read(VECTOR_ASSET_PATHS.svg),
  lottie: read(VECTOR_ASSET_PATHS.lottie),
  cube: read(VECTOR_ASSET_PATHS.cube),
});
