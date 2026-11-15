/**
 * Generates spine/assets/tile.png, the image in the reference scene, with
 * CanvasKit: a 512x512 abstract landscape (gradient sky, sun, rings, hills and
 * a dot field). No external images are used.
 *
 * Run: pnpm -F @omni/examples make:tile
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadCanvasKit } from '@omni/render';

export const TILE_SIZE = 512;
export const TILE_PATH = fileURLToPath(new URL('./assets/tile.png', import.meta.url));

/** The tile as PNG bytes. Deterministic for a given canvaskit-wasm version. */
export async function makeTile(): Promise<Uint8Array> {
  const ck = await loadCanvasKit();
  const size = TILE_SIZE;
  const info = {
    width: size,
    height: size,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Premul,
    colorSpace: ck.ColorSpace.SRGB,
  };
  const pixels = ck.Malloc(Uint8Array, size * size * 4);
  const surface = ck.MakeRasterDirectSurface(info, pixels, size * 4);
  if (surface === null) throw new Error('Could not create the tile surface.');
  const canvas = surface.getCanvas();
  const paint = new ck.Paint();
  paint.setAntiAlias(true);
  const color = (hex: string, alpha = 1): Float32Array => {
    const n = Number.parseInt(hex.slice(1), 16);
    return ck.Color4f(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, alpha);
  };
  const fill = (shader: ReturnType<typeof ck.Shader.MakeLinearGradient> | null, c?: Float32Array): void => {
    paint.setStyle(ck.PaintStyle.Fill);
    paint.setShader(shader);
    if (c !== undefined) paint.setColor(c);
  };

  // Sky.
  const sky = ck.Shader.MakeLinearGradient(
    [0, 0],
    [0, size],
    [color('#1e3a8a'), color('#7c3aed'), color('#f472b6')],
    [0, 0.6, 1],
    ck.TileMode.Clamp,
    undefined,
    1,
  );
  fill(sky);
  canvas.drawRect(ck.XYWHRect(0, 0, size, size), paint);
  sky.delete();

  // Sun with a soft halo.
  const halo = ck.Shader.MakeRadialGradient(
    [340, 210],
    170,
    [color('#fde68a', 0.9), color('#fb923c', 0.35), color('#fb923c', 0)],
    [0, 0.45, 1],
    ck.TileMode.Clamp,
    undefined,
    1,
  );
  fill(halo);
  canvas.drawCircle(340, 210, 170, paint);
  halo.delete();
  fill(null, color('#fff7ed'));
  canvas.drawCircle(340, 210, 58, paint);

  // Rings around the sun.
  paint.setShader(null);
  paint.setStyle(ck.PaintStyle.Stroke);
  for (let i = 0; i < 5; i++) {
    paint.setStrokeWidth(3);
    paint.setColor(color('#fef3c7', 0.5 - i * 0.08));
    canvas.drawCircle(340, 210, 80 + i * 22, paint);
  }

  // Three layers of hills.
  const hills = [
    { y: 330, amp: 34, color: '#4c1d95', phase: 0.4 },
    { y: 380, amp: 28, color: '#312e81', phase: 1.7 },
    { y: 430, amp: 22, color: '#0f172a', phase: 3.1 },
  ];
  for (const hill of hills) {
    const builder = new ck.PathBuilder();
    builder.moveTo(0, size);
    for (let x = 0; x <= size; x += 8) {
      builder.lineTo(x, hill.y + Math.sin(x / 61 + hill.phase) * hill.amp + Math.sin(x / 23 + hill.phase * 2) * 6);
    }
    builder.lineTo(size, size);
    builder.close();
    const path = builder.detachAndDelete();
    fill(null, color(hill.color));
    canvas.drawPath(path, paint);
    path.delete();
  }

  // A field of dots over the front hill, sized by a fixed pattern (no randomness).
  fill(null, color('#e0e7ff', 0.55));
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 24; col++) {
      const x = 12 + col * 21 + (row % 2) * 10;
      const y = 452 + row * 10;
      const r = 1.2 + ((col * 7 + row * 3) % 5) * 0.35;
      canvas.drawCircle(x, y, r, paint);
    }
  }

  surface.flush();
  const image = surface.makeImageSnapshot();
  const png = image.encodeToBytes();
  image.delete();
  paint.delete();
  surface.delete();
  ck.Free(pixels);
  if (png === null) throw new Error('CanvasKit could not encode the tile as PNG.');
  return png;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const png = await makeTile();
  writeFileSync(TILE_PATH, png);
  process.stdout.write(`Wrote ${TILE_PATH} (${png.length} bytes)\n`);
}
