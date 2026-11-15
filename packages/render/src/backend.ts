/**
 * The backend interface (design section 5): create a surface, draw a
 * FrameState on it, read its pixels back, and free everything. Every backend
 * shares the drawing code in src/draw: the CPU raster backend (Node and
 * browsers, raster-backend.ts) and the browser WebGL2 backend
 * (browser/webgl-backend.ts).
 */
import type { Color, FrameState, Mat2D } from '@omni/core';
import type { CanvasKit, Image } from 'canvaskit-wasm';
import type { LayerCache } from './cache/layer-cache.ts';
import type { DrawEnv } from './draw/env.ts';
import type { DrawStats, LayerUse } from './draw/executor.ts';
import type { ImageStore } from './draw/resources.ts';

export type RenderSurface = { readonly width: number; readonly height: number };

export type DrawOptions = {
  /** Device transform applied before every op matrix, for example an output scale. Default identity. */
  base?: Mat2D;
  /** Clear color before drawing (straight-alpha sRGB in 0..1), or null for transparent. Default null. */
  background?: Color | null;
  /** Op ranges to draw from layer images (see selectLayers). */
  layers?: readonly LayerUse[];
  cache?: LayerCache<Image> | null;
  stats?: DrawStats;
};

export interface Backend<S extends RenderSurface = RenderSurface> {
  readonly name: string;
  createSurface(width: number, height: number): S;
  /** Paint a frame. Synchronous and pure: the same frame and options always give the same pixels. */
  draw(frame: FrameState, surface: S, options?: DrawOptions): void;
  /**
   * The surface's pixels as unpremultiplied sRGB RGBA bytes, rows top to
   * bottom, width * 4 bytes per row. Writes into `out` when given.
   */
  readPixels(surface: S, out?: Uint8Array): Uint8Array;
  dispose(): void;
}

/** A backend built on CanvasKit, which a FrameRenderer can drive (layer selection needs its DrawEnv). */
export interface CanvasKitBackend<S extends RenderSurface = RenderSurface> extends Backend<S> {
  readonly ck: CanvasKit;
  readonly images: ImageStore;
  /** The drawing environment for a surface under a device transform. */
  env(surface: S, base?: Readonly<Mat2D>): DrawEnv;
  disposeSurface(surface: S): void;
}
