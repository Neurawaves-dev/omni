/**
 * The Node frame renderer: a composition on the Node raster backend, with
 * image assets read from disk and synchronous SHA-256 frame hashes. The
 * drawing loop itself is shared with browsers (frame-core.ts).
 */
import type { Composition } from '@omni/core';
import { type AssetOptions, loadImageAssets, runAssetLoaders } from './assets.ts';
import { FrameRendererCore, type FrameRendererCoreOptions } from './frame-core.ts';
import { frameHash } from './hash.ts';
import { createNodeBackend, type NodeRasterBackend, type NodeSurface } from './node-backend.ts';

export {
  DEFAULT_LAYER_CACHE_BYTES,
  type FrameRendererStats,
  type LayerCacheOptions,
  type OutputGeometry,
  outputGeometry,
} from './frame-core.ts';

export type FrameRendererOptions = FrameRendererCoreOptions & {
  /** Default: a new Node raster backend on this thread's CanvasKit, disposed with the renderer. */
  backend?: NodeRasterBackend;
  assets?: AssetOptions;
};

export class FrameRenderer extends FrameRendererCore<NodeSurface, NodeRasterBackend> {
  /** SHA-256 of a rendered frame. */
  hash(frame: number): string {
    return frameHash(this.render(frame));
  }
}

/**
 * Prepare a composition for rendering: load CanvasKit (once per thread), decode image assets, run the registered
 * asset loaders (registerAssetLoader), create the surface.
 */
export async function createFrameRenderer(ir: Composition, options: FrameRendererOptions = {}): Promise<FrameRenderer> {
  const owns = options.backend === undefined;
  const backend = options.backend ?? (await createNodeBackend());
  try {
    await loadImageAssets(ir, backend.images, options.assets);
    await runAssetLoaders(ir, options.assets);
    return new FrameRenderer(ir, backend, owns, options);
  } catch (error) {
    if (owns) backend.dispose();
    throw error;
  }
}
