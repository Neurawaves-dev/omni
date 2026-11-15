/**
 * The browser CPU raster backend: exactly the backend Node renders with
 * (premultiplied RGBA in WASM memory, the same CanvasKit build), so frames
 * equal Node's byte for byte. It shows a frame by copying it into a canvas
 * with putImageData, which is what CanvasKit's MakeSWCanvasSurface does too,
 * but MakeSWCanvasSurface draws into unpremultiplied memory, which is slower
 * and rounds translucent pixels differently (render.md, CanvasKit and
 * backends).
 */
import { renderError } from '../errors.ts';
import { RasterBackend, type RasterSurface } from '../raster-backend.ts';
import type { DrawCanvas } from './webgl-backend.ts';

type Context2D = { putImageData(data: ImageData, x: number, y: number): void };

export class BrowserRasterBackend extends RasterBackend {
  override readonly name: string = 'browser-raster';

  /** Copy a surface's last frame into a canvas of the same size. */
  present(surface: RasterSurface, canvas: DrawCanvas, scratch?: Uint8Array): void {
    const rgba = this.readPixels(surface, scratch);
    const ctx = (canvas as { getContext(id: '2d'): Context2D | null }).getContext('2d');
    if (ctx === null) {
      throw renderError(
        'OMNI_RENDER_BAD_OPTIONS',
        'The canvas has no 2D context; it may already hold a WebGL context.',
        {
          hint: 'Give the raster backend a canvas of its own, or use the WebGL backend for a canvas that has a WebGL context.',
        },
      );
    }
    const data = new ImageData(
      new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.byteLength),
      surface.width,
      surface.height,
    );
    ctx.putImageData(data, 0, 0);
  }
}
