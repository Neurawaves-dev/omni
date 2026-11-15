/**
 * A composition bound to a browser backend: WebGL2 (GPU, the default) or
 * the CPU raster backend (frames equal to Node's, byte for byte). Frames go
 * to an offscreen surface, or to a canvas the page shows. The drawing loop is
 * the one Node uses (frame-core.ts).
 */
import type { Composition } from '@omni/core';
import type { CanvasKitBackend } from '../backend.ts';
import { frameDigest } from '../digest.ts';
import { renderError } from '../errors.ts';
import { FrameRendererCore, type FrameRendererCoreOptions } from '../frame-core.ts';
import type { RasterSurface } from '../raster-backend.ts';
import { type BrowserAssetOptions, fetchImageAssets } from './assets.ts';
import { type BrowserCanvasKitOptions, loadCanvasKit } from './canvaskit.ts';
import { BrowserRasterBackend } from './raster-backend.ts';
import { type DrawCanvas, WebGLBackend, type WebGLBackendOptions, type WebGLSurface } from './webgl-backend.ts';

export type BrowserBackendKind = 'webgl' | 'raster';
export type BrowserSurface = WebGLSurface | RasterSurface;
export type BrowserBackend = CanvasKitBackend<BrowserSurface>;

export type BrowserRendererOptions = FrameRendererCoreOptions & {
  /** "webgl" (default), "raster", or a backend to share between renderers (the renderer then does not dispose it). */
  backend?: BrowserBackendKind | WebGLBackend | BrowserRasterBackend;
  /**
   * Draw into this canvas (for display). The output size defaults to the
   * canvas's pixel size. WebGL draws on it directly; raster copies each frame
   * in with present(). Default: an offscreen surface.
   */
  canvas?: DrawCanvas;
  assets?: BrowserAssetOptions;
  /** Where canvaskit.wasm is, if CanvasKit is not loaded yet. */
  canvasKit?: BrowserCanvasKitOptions;
  webgl?: WebGLBackendOptions;
};

export class BrowserRenderer extends FrameRendererCore<BrowserSurface, BrowserBackend> {
  /** The canvas frames are shown on, or null for offscreen rendering. */
  readonly canvas: DrawCanvas | null;
  readonly kind: BrowserBackendKind;
  #scratch: Uint8Array | undefined;

  constructor(
    ir: Composition,
    backend: WebGLBackend | BrowserRasterBackend,
    owns: boolean,
    options: BrowserRendererOptions,
  ) {
    const canvas = options.canvas ?? null;
    const sized =
      canvas === null || options.width !== undefined || options.height !== undefined
        ? options
        : { ...options, width: canvas.width, height: canvas.height };
    const surface = backend instanceof WebGLBackend && canvas !== null ? backend.attach(canvas) : undefined;
    super(ir, backend as BrowserBackend, owns, sized, surface);
    this.canvas = canvas;
    this.kind = backend instanceof WebGLBackend ? 'webgl' : 'raster';
  }

  /** Make the last drawn frame visible on the canvas (raster copies it in; WebGL already drew there). */
  present(): void {
    if (this.canvas === null || this.kind === 'webgl') return;
    this.#scratch ??= new Uint8Array(this.width * this.height * 4);
    (this.backend as unknown as BrowserRasterBackend).present(
      this.surface as RasterSurface,
      this.canvas,
      this.#scratch,
    );
  }

  /** Draw an output frame and show it. */
  showFrame(frame: number): void {
    this.drawFrame(frame);
    this.present();
  }

  /** Draw the composition at time t (seconds) and show it. */
  showTime(t: number): void {
    this.drawTime(t);
    this.present();
  }

  /** SHA-256 of a rendered frame (SubtleCrypto), equal to the Node renderer's hash for the raster backend. */
  hash(frame: number): Promise<string> {
    return frameDigest(this.render(frame));
  }
}

/**
 * Prepare a composition for rendering in a browser: load CanvasKit (once per
 * page), fetch and decode image assets, create the surface.
 */
export async function createBrowserRenderer(
  ir: Composition,
  options: BrowserRendererOptions = {},
): Promise<BrowserRenderer> {
  const given = options.backend ?? 'webgl';
  const owns = typeof given === 'string';
  let backend: WebGLBackend | BrowserRasterBackend;
  if (typeof given === 'string') {
    if (given !== 'webgl' && given !== 'raster') {
      throw renderError('OMNI_RENDER_BAD_OPTIONS', `Unknown browser backend "${String(given)}".`, {
        hint: 'Use "webgl" or "raster".',
      });
    }
    const ck = await loadCanvasKit(options.canvasKit);
    backend = given === 'webgl' ? new WebGLBackend(ck, options.webgl) : new BrowserRasterBackend(ck);
  } else {
    backend = given;
  }
  try {
    await fetchImageAssets(ir, backend.images, options.assets);
    return new BrowserRenderer(ir, backend, owns, options);
  } catch (error) {
    if (owns) backend.dispose();
    throw error;
  }
}
