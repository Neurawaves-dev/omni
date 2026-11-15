/**
 * A quick frame sheet for looking at a scene: sampled frames in a grid, each
 * labeled with its time. T17 builds the real frame sheets; this is the dev
 * tool T3 used to review its reference scene.
 *
 *   node packages/text/scripts/sheet.ts <module.ts> <out.png> [frame ...] [--full] [--export <name>]
 *
 * --full also writes each sampled frame at full size next to the sheet;
 * --export picks a named export instead of the default.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createFrameRenderer, loadComposition, moduleSource } from '@omni/render';
import { resolveStyle, textReady } from '../src/index.ts';

const argv = process.argv.slice(2);
const exportAt = argv.indexOf('--export');
const exportName = exportAt >= 0 ? argv[exportAt + 1] : undefined;
const args = exportAt >= 0 ? [...argv.slice(0, exportAt), ...argv.slice(exportAt + 2)] : argv;
const full = args.includes('--full');
const [modulePath, outPath, ...frameArgs] = args.filter((a) => a !== '--full');
if (modulePath === undefined || outPath === undefined) {
  process.stderr.write('Usage: node packages/text/scripts/sheet.ts <module.ts> <out.png> [frame ...]\n');
  process.exit(2);
}
const ir = await loadComposition(moduleSource(resolve(modulePath), undefined, exportName));
const engine = await textReady();
const ck = engine.ck;
const renderer = await createFrameRenderer(ir, {
  background: '#000000',
  assets: { baseDir: dirname(resolve(modulePath)) },
});
const count = renderer.frameCount;
const frames =
  frameArgs.length > 0
    ? frameArgs.map(Number)
    : [0, 0.12, 0.25, 0.37, 0.5, 0.62, 0.75, 0.87, 1].map((u) => Math.min(count - 1, Math.round(u * (count - 1))));
const cols = 3;
const cellW = 640;
const cellH = Math.round((cellW * renderer.height) / renderer.width);
const labelH = 34;
const rows = Math.ceil(frames.length / cols);
const surface = ck.MakeSurface(cols * cellW, rows * (cellH + labelH));
if (surface === null) throw new Error('could not make the sheet surface');
const canvas = surface.getCanvas();
canvas.clear(ck.Color4f(0.92, 0.93, 0.95, 1));
const paint = new ck.Paint();
const info = {
  width: renderer.width,
  height: renderer.height,
  colorType: ck.ColorType.RGBA_8888,
  alphaType: ck.AlphaType.Unpremul,
  colorSpace: ck.ColorSpace.SRGB,
};
for (const [k, frame] of frames.entries()) {
  const rgba = renderer.render(frame);
  const image = ck.MakeImage(info, rgba, renderer.width * 4);
  if (image === null) throw new Error('could not wrap a frame');
  if (full) {
    const bytes = image.encodeToBytes();
    if (bytes !== null) {
      mkdirSync(dirname(resolve(outPath)), { recursive: true });
      writeFileSync(resolve(outPath).replace(/\.png$/, `-${String(frame).padStart(4, '0')}.png`), bytes);
    }
  }
  const x = (k % cols) * cellW;
  const y = Math.floor(k / cols) * (cellH + labelH);
  canvas.drawImageRectOptions(
    image,
    Float32Array.of(0, 0, renderer.width, renderer.height),
    Float32Array.of(x, y + labelH, x + cellW, y + labelH + cellH),
    ck.FilterMode.Linear,
    ck.MipmapMode.Linear,
    paint,
  );
  image.delete();
  const seconds = (frame * renderer.fps.den) / renderer.fps.num;
  const label = engine.layout({
    spans: [
      {
        text: `frame ${frame}  ·  ${seconds.toFixed(2)} s`,
        style: resolveStyle([{ font: 'JetBrains Mono', size: 18 }], 'sheet'),
      },
    ],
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
renderer.dispose();
if (png === null) throw new Error('could not encode the sheet');
mkdirSync(dirname(resolve(outPath)), { recursive: true });
writeFileSync(resolve(outPath), png);
process.stdout.write(`Wrote ${resolve(outPath)}: frames ${frames.join(', ')}\n`);
