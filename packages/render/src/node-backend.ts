/**
 * The Node raster backend: the shared CPU raster backend (raster-backend.ts)
 * on this thread's CanvasKit instance, loaded from canvaskit-wasm in Node.
 */
import { loadCanvasKit } from './canvaskit.ts';
import { RasterBackend, type RasterBackendOptions, type RasterSurface } from './raster-backend.ts';

export type NodeSurface = RasterSurface;
export type NodeBackendOptions = RasterBackendOptions;

export class NodeRasterBackend extends RasterBackend {
  override readonly name: string = 'node-raster';
}

/** A Node raster backend on this thread's CanvasKit instance. */
export async function createNodeBackend(options: NodeBackendOptions = {}): Promise<NodeRasterBackend> {
  return new NodeRasterBackend(await loadCanvasKit(), options);
}
