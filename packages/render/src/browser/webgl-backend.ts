/**
 * The browser WebGL2 backend: CanvasKit's GPU backend (Skia Ganesh on
 * WebGL2) drawing into a canvas. Each surface owns one canvas and its WebGL2
 * context; layer images are GPU render targets of the same context. It
 * shares every drawer with the CPU raster backend, so frames differ from
 * Node's only by how the GPU rasterizes (antialiasing, gradient precision);
 * the parity harness measures by how much.
 */
import { type FrameState, IDENTITY, type Mat2D } from '@omni/core';
import type { CanvasKit, GrDirectContext, MallocObj, Surface, WebGLOptions } from 'canvaskit-wasm';
import type { CanvasKitBackend, DrawOptions, RenderSurface } from '../backend.ts';
import { type CustomDrawerRegistry, defaultCustomDrawers } from '../draw/custom.ts';
import { type DrawEnv, deletePaints, makePaints, type Paints } from '../draw/env.ts';
import { execute } from '../draw/executor.ts';
import { ImageStore, PathCache } from '../draw/resources.ts';
import { renderError } from '../errors.ts';
import { unpremultiply } from '../pixels.ts';
import { checkSurfaceSize } from '../raster-backend.ts';

export type DrawCanvas = HTMLCanvasElement | OffscreenCanvas;

export type WebGLSurface = RenderSurface & {
  readonly kind: 'webgl';
  readonly canvas: DrawCanvas;
  readonly handle: number;
  readonly context: GrDirectContext;
  readonly surface: Surface;
  /** The WebGL2 context, for reporting (renderer strings) and context-loss checks. */
  readonly gl: WebGL2RenderingContext | null;
  /** Readback buffer in WASM memory, made on first readPixels. */
  read: MallocObj | null;
  opaque: boolean;
  lost: boolean;
  disposed: boolean;
};

export type WebGLBackendOptions = {
  custom?: CustomDrawerRegistry;
  /** Context attributes on top of Omni's (WebGL2, no MSAA, a preserved drawing buffer). */
  attributes?: WebGLOptions;
};

/** Whether this page can make a WebGL2 context at all. */
export function hasWebGL2(): boolean {
  try {
    const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    (gl?.getExtension('WEBGL_lose_context') as { loseContext(): void } | null)?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}

/** The GPU behind a WebGL2 context, as the unmasked renderer string when the browser shares it. */
export function glRenderer(gl: WebGL2RenderingContext | null): string {
  if (gl === null) return 'unknown';
  const ext = gl.getExtension('WEBGL_debug_renderer_info') as { UNMASKED_RENDERER_WEBGL: number } | null;
  return String(gl.getParameter(ext === null ? gl.RENDERER : ext.UNMASKED_RENDERER_WEBGL));
}

export class WebGLBackend implements CanvasKitBackend<WebGLSurface> {
  readonly name = 'webgl2';
  readonly ck: CanvasKit;
  readonly paths: PathCache;
  readonly images: ImageStore;
  readonly custom: CustomDrawerRegistry;
  readonly #attributes: WebGLOptions;
  readonly #paints: Paints;
  readonly #surfaces = new Set<WebGLSurface>();
  #disposed = false;

  constructor(ck: CanvasKit, options: WebGLBackendOptions = {}) {
    this.ck = ck;
    this.paths = new PathCache(ck);
    this.images = new ImageStore(ck);
    this.custom = options.custom ?? defaultCustomDrawers;
    // Skia antialiases itself; MSAA would change edges. Keep the drawing buffer so pixels can be read after presenting.
    this.#attributes = { majorVersion: 2, antialias: 0, preserveDrawingBuffer: 1, ...options.attributes };
    this.#paints = makePaints(ck);
  }

  /** A surface on a new offscreen canvas (an OffscreenCanvas where the browser has one). */
  createSurface(width: number, height: number): WebGLSurface {
    this.#alive();
    checkSurfaceSize(width, height);
    let canvas: DrawCanvas;
    if (typeof OffscreenCanvas === 'function') canvas = new OffscreenCanvas(width, height);
    else {
      canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
    }
    return this.attach(canvas);
  }

  /** A surface on a canvas the page owns (a visible <canvas>, say), at the canvas's pixel size. */
  attach(canvas: DrawCanvas): WebGLSurface {
    this.#alive();
    const { ck } = this;
    const { width, height } = canvas;
    checkSurfaceSize(width, height);
    const handle = ck.GetWebGLContext(canvas, this.#attributes);
    if (!(handle > 0)) {
      throw renderError('OMNI_RENDER_WEBGL', 'This browser could not create a WebGL2 context.', {
        details: { handle },
      });
    }
    const gl = (canvas as { getContext(id: 'webgl2'): WebGL2RenderingContext | null }).getContext('webgl2');
    const context = ck.MakeWebGLContext(handle);
    if (context === null) {
      ck.deleteContext(handle);
      throw renderError('OMNI_RENDER_WEBGL', 'CanvasKit could not make a GPU context on WebGL2.');
    }
    const surface = ck.MakeOnScreenGLSurface(context, width, height, ck.ColorSpace.SRGB);
    if (surface === null) {
      context.delete();
      ck.deleteContext(handle);
      throw renderError('OMNI_RENDER_WEBGL', `CanvasKit could not make a ${width}x${height} WebGL2 surface.`);
    }
    const created: WebGLSurface = {
      kind: 'webgl',
      width,
      height,
      canvas,
      handle,
      context,
      surface,
      gl,
      read: null,
      opaque: false,
      lost: false,
      disposed: false,
    };
    canvas.addEventListener('webglcontextlost', () => {
      created.lost = true;
    });
    this.#surfaces.add(created);
    return created;
  }

  env(target: WebGLSurface, base: Readonly<Mat2D> = IDENTITY): DrawEnv {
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

  draw(frame: FrameState, target: WebGLSurface, options: DrawOptions = {}): void {
    this.#usable(target);
    const env = this.env(target, options.base ?? IDENTITY);
    const [r, g, b, a] = options.background ?? [0, 0, 0, 0];
    env.canvas.clear(this.ck.Color4f(r, g, b, a));
    target.opaque = a >= 1;
    execute(env, frame.ops, {
      ...(options.layers === undefined ? {} : { layers: options.layers }),
      ...(options.cache === undefined ? {} : { cache: options.cache }),
      ...(options.stats === undefined ? {} : { stats: options.stats }),
    });
    target.surface.flush();
  }

  /** The surface's pixels, read back from the GPU: unpremultiplied RGBA, rows top to bottom. */
  readPixels(target: WebGLSurface, out?: Uint8Array): Uint8Array {
    this.#usable(target);
    const { ck } = this;
    const size = target.width * target.height * 4;
    const dst = out ?? new Uint8Array(size);
    if (dst.length !== size) {
      throw renderError('OMNI_RENDER_BAD_OPTIONS', `readPixels needs a buffer of ${size} bytes, got ${dst.length}.`);
    }
    target.read ??= ck.Malloc(Uint8Array, size);
    const info = {
      width: target.width,
      height: target.height,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Premul,
      colorSpace: ck.ColorSpace.SRGB,
    };
    const got = target.surface.getCanvas().readPixels(0, 0, info, target.read, target.width * 4);
    if (got === null) throw renderError('OMNI_RENDER_WEBGL', 'Reading pixels back from the GPU failed.');
    const src = target.read.toTypedArray() as Uint8Array;
    if (target.opaque) dst.set(src);
    else unpremultiply(src, dst);
    return dst;
  }

  disposeSurface(target: WebGLSurface): void {
    if (target.disposed) return;
    target.disposed = true;
    target.surface.delete();
    if (target.read !== null) this.ck.Free(target.read);
    target.read = null;
    if (!target.lost) target.context.releaseResourcesAndAbandonContext();
    target.context.delete();
    this.ck.deleteContext(target.handle);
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

  #usable(target: WebGLSurface): void {
    this.#alive();
    if (target.disposed) throw renderError('OMNI_RENDER_SURFACE', 'This surface was disposed.');
    if (target.lost || target.gl?.isContextLost() === true) {
      target.lost = true;
      throw renderError('OMNI_RENDER_WEBGL', 'The WebGL2 context was lost.', {
        hint: 'Create a new renderer; browsers drop GPU contexts under memory pressure or when the GPU resets.',
      });
    }
  }
}
