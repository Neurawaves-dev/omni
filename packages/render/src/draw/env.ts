import type { Mat2D } from '@omni/core';
import type { Canvas, CanvasKit, Paint as CkPaint, Surface } from 'canvaskit-wasm';
import type { CustomDrawerRegistry } from './custom.ts';
import type { ImageStore, PathCache } from './resources.ts';

/** Reusable CanvasKit paints. Drawers set every field they rely on before each use. */
export type Paints = { fill: CkPaint; stroke: CkPaint; image: CkPaint; layer: CkPaint };

/** Everything a drawer needs to paint one op. */
export type DrawEnv = {
  readonly ck: CanvasKit;
  readonly canvas: Canvas;
  /** Device transform applied before every op matrix: output scaling, and the offset of a layer image. */
  readonly base: Readonly<Mat2D>;
  /** Device size of the canvas, for bounds. */
  readonly width: number;
  readonly height: number;
  readonly paths: PathCache;
  readonly images: ImageStore;
  readonly custom: CustomDrawerRegistry;
  readonly paints: Paints;
  /** A transparent premultiplied raster surface for layer images, or null if it cannot be made. */
  readonly makeSurface: (width: number, height: number) => Surface | null;
};

export function makePaints(ck: CanvasKit): Paints {
  const make = (): CkPaint => {
    const paint = new ck.Paint();
    paint.setAntiAlias(true);
    return paint;
  };
  return { fill: make(), stroke: make(), image: make(), layer: make() };
}

export function deletePaints(paints: Paints): void {
  paints.fill.delete();
  paints.stroke.delete();
  paints.image.delete();
  paints.layer.delete();
}
