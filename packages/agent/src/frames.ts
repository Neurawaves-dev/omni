/**
 * Frames as PNG files for `omni stills` and `omni sheet`: CanvasKit encodes
 * the renderer's RGBA bytes, scales them, and lays frames out in a labeled
 * grid.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, relative } from 'node:path';
import { type CanvasKit, loadCanvasKit } from '@omni/render';
import { resolveStyle, textReady } from '@omni/text';

type CkImage = NonNullable<ReturnType<CanvasKit['MakeImage']>>;

/** An RGBA image wrapped for CanvasKit. The caller deletes it. */
export function rgbaImage(ck: CanvasKit, rgba: Uint8Array, width: number, height: number): CkImage {
  const image = ck.MakeImage(
    {
      width,
      height,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB,
    },
    rgba,
    width * 4,
  );
  if (image === null) throw new Error('CanvasKit could not wrap the frame as an image.');
  return image;
}

/** PNG bytes of an image, scaled to `width` pixels wide when given (smaller only). */
export function encodePng(ck: CanvasKit, image: CkImage, width?: number): Uint8Array {
  let source = image;
  let scaled: CkImage | undefined;
  if (width !== undefined && width < image.width()) {
    const height = Math.max(1, Math.round((image.height() * width) / image.width()));
    const surface = ck.MakeSurface(width, height);
    if (surface === null) throw new Error('CanvasKit could not make a surface to scale into.');
    const paint = new ck.Paint();
    surface
      .getCanvas()
      .drawImageRectOptions(
        image,
        Float32Array.of(0, 0, image.width(), image.height()),
        Float32Array.of(0, 0, width, height),
        ck.FilterMode.Linear,
        ck.MipmapMode.Linear,
        paint,
      );
    paint.delete();
    scaled = surface.makeImageSnapshot();
    surface.delete();
    source = scaled;
  }
  const bytes = source.encodeToBytes();
  scaled?.delete();
  if (bytes === null) throw new Error('CanvasKit could not encode the PNG.');
  return bytes;
}

/** Write a file, creating its folder. */
export async function writeFileDeep(path: string, bytes: Uint8Array | string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
}

export type SheetCell = { image: CkImage; label: string };

/** A grid of labeled frames as one PNG: `cols` columns, each cell `cellWidth` wide. */
export async function composeSheet(cells: readonly SheetCell[], cols: number, cellWidth: number): Promise<Uint8Array> {
  const engine = await textReady();
  const ck = await loadCanvasKit();
  const first = cells[0];
  if (first === undefined) throw new Error('A sheet needs at least one frame.');
  const cellHeight = Math.round((cellWidth * first.image.height()) / first.image.width());
  const labelHeight = 34;
  const rows = Math.ceil(cells.length / cols);
  const surface = ck.MakeSurface(cols * cellWidth, rows * (cellHeight + labelHeight));
  if (surface === null) throw new Error('CanvasKit could not make the sheet surface.');
  const canvas = surface.getCanvas();
  canvas.clear(ck.Color4f(0.92, 0.93, 0.95, 1));
  const paint = new ck.Paint();
  for (const [k, cell] of cells.entries()) {
    const x = (k % cols) * cellWidth;
    const y = Math.floor(k / cols) * (cellHeight + labelHeight);
    canvas.drawImageRectOptions(
      cell.image,
      Float32Array.of(0, 0, cell.image.width(), cell.image.height()),
      Float32Array.of(x, y + labelHeight, x + cellWidth, y + labelHeight + cellHeight),
      ck.FilterMode.Linear,
      ck.MipmapMode.Linear,
      paint,
    );
    const label = engine.layout({
      spans: [{ text: cell.label, style: resolveStyle([{ font: 'JetBrains Mono', size: 18 }], 'sheet') }],
      align: 'start',
      direction: 'ltr',
      width: null,
      maxLines: null,
      ellipsis: null,
    });
    canvas.drawParagraph(label.paragraph, x + 10, y + 6);
  }
  paint.delete();
  const snapshot = surface.makeImageSnapshot();
  const png = snapshot.encodeToBytes();
  snapshot.delete();
  surface.delete();
  if (png === null) throw new Error('CanvasKit could not encode the sheet.');
  return png;
}

/** A path as shown to people: relative to the working folder when it is inside it, else absolute. */
export function shown(cwd: string, path: string): string {
  const rel = relative(cwd, path);
  return rel === '' || rel.startsWith('..') ? path : rel;
}
