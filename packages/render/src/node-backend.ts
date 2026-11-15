/**
 * The Node raster backend: CanvasKit's CPU rasterizer drawing into
 * premultiplied RGBA memory that the backend owns, so reading a frame back is
 * one copy (plus an unpremultiply pass when the frame has transparency).
 */
import { type FrameState, IDENTITY, type Mat2D } from '@omni/core';
import type { CanvasKit, MallocObj, Surface } from 'canvaskit-wasm';
import type { Backend, DrawOptions, RenderSurface } from './backend.ts';
import { loadCanvasKit } from './canvaskit.ts';
import { type CustomDrawerRegistry, defaultCustomDrawers } from './draw/custom.ts';
import { type DrawEnv, deletePaints, makePaints, type Paints } from './draw/env.ts';
import { execute } from './draw/executor.ts';
import { ImageStore, PathCache } from './draw/resources.ts';
import { renderError } from './errors.ts';
import { unpremultiply } from './pixels.ts';

const MAX_SIZE = 16384;

export type NodeSurface = RenderSurface & {
  readonly surface: Surface;
  readonly pixels: MallocObj;
  /** True when the last draw cleared to an opaque color, so every pixel is opaque. */
  opaque: boolean;
  disposed: boolean;
};

export type NodeBackendOptions = {
  /** Drawers for custom op kinds. Default: the shared registry. */
  custom?: CustomDrawerRegistry;
};

export class NodeRasterBackend implements Backend<NodeSurface> {
  readonly name = 'node-raster';
  readonly ck: CanvasKit;
  readonly paths: PathCache;
  readonly images: ImageStore;
  readonly custom: CustomDrawerRegistry;
  readonly #paints: Paints;
  readonly #surfaces = new Set<NodeSurface>();
  #disposed = false;

  constructor(ck: CanvasKit, options: NodeBackendOptions = {}) {
    this.ck = ck;
    this.paths = new PathCache(ck);
    this.images = new ImageStore(ck);
    this.custom = options.custom ?? defaultCustomDrawers;
    this.#paints = makePaints(ck);
  }

  createSurface(width: number, height: number): NodeSurface {
    this.#alive();
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width > MAX_SIZE ||
      height > MAX_SIZE
    ) {
      throw renderError(
        'OMNI_RENDER_SURFACE',
        `Surface size must be whole pixels from 1 to ${MAX_SIZE}, got ${width}x${height}.`,
      );
    }
    const { ck } = this;
    const pixels = ck.Malloc(Uint8Array, width * height * 4);
    const info = {
      width,
      height,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Premul,
      colorSpace: ck.ColorSpace.SRGB,
    };
    const surface = ck.MakeRasterDirectSurface(info, pixels, width * 4);
    if (surface === null) {
      ck.Free(pixels);
      throw renderError('OMNI_RENDER_SURFACE', `CanvasKit could not create a ${width}x${height} surface.`);
    }
    const created: NodeSurface = { width, height, surface, pixels, opaque: false, disposed: false };
    this.#surfaces.add(created);
    return created;
  }

  /** The drawing environment for a surface under a device transform. */
  env(target: NodeSurface, base: Readonly<Mat2D> = IDENTITY): DrawEnv {
    const { ck } = this;
    const main = target.surface;
    return {
      ck,
      canvas: main.getCanvas(),
      base,
      width: target.width,
      height: target.height,
      paths: this.paths,
      images: this.images,
      custom: this.custom,
      paints: this.#paints,
      makeSurface: (w, h) =>
        main.makeSurface({
          width: w,
          height: h,
          colorType: ck.ColorType.RGBA_8888,
          alphaType: ck.AlphaType.Premul,
          colorSpace: ck.ColorSpace.SRGB,
        }),
    };
  }

  draw(frame: FrameState, target: NodeSurface, options: DrawOptions = {}): void {
    this.#alive();
    if (target.disposed) throw renderError('OMNI_RENDER_SURFACE', 'This surface was disposed.');
    const env = this.env(target, options.base ?? IDENTITY);
    const background = options.background ?? null;
    const [r, g, b, a] = background ?? [0, 0, 0, 0];
    env.canvas.clear(this.ck.Color4f(r, g, b, a));
    target.opaque = a >= 1;
    execute(env, frame.ops, {
      ...(options.layers === undefined ? {} : { layers: options.layers }),
      ...(options.cache === undefined ? {} : { cache: options.cache }),
      ...(options.stats === undefined ? {} : { stats: options.stats }),
    });
    target.surface.flush();
  }

  readPixels(target: NodeSurface, out?: Uint8Array): Uint8Array {
    this.#alive();
    const size = target.width * target.height * 4;
    const dst = out ?? new Uint8Array(size);
    if (dst.length !== size) {
      throw renderError('OMNI_RENDER_BAD_OPTIONS', `readPixels needs a buffer of ${size} bytes, got ${dst.length}.`);
    }
    const src = target.pixels.toTypedArray() as Uint8Array;
    if (target.opaque) dst.set(src);
    else unpremultiply(src, dst);
    return dst;
  }

  disposeSurface(target: NodeSurface): void {
    if (target.disposed) return;
    target.disposed = true;
    target.surface.delete();
    this.ck.Free(target.pixels);
    this.#surfaces.delete(target);
  }

  dispose(): void {
    if (this.#disposed) return;
    for (const target of [...this.#surfaces]) this.disposeSurface(target);
    this.paths.dispose();
    this.images.dispose();
    deletePaints(this.#paints);
    this.#disposed = true;
  }

  #alive(): void {
    if (this.#disposed) throw renderError('OMNI_RENDER_SURFACE', 'This backend was disposed.');
  }
}

/** A Node raster backend on this thread's CanvasKit instance. */
export async function createNodeBackend(options: NodeBackendOptions = {}): Promise<NodeRasterBackend> {
  return new NodeRasterBackend(await loadCanvasKit(), options);
}
