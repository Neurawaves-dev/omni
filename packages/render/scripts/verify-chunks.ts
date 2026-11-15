/**
 * Proves chunked rendering joins without seams: renders a module losslessly
 * (RGB H.264, qp 0) with 1 worker and with N workers, decodes both files, and
 * checks that every decoded frame equals the frame the renderer drew, in
 * order, with uniform timestamps and no frame duplicated or missing.
 *
 * Usage: node packages/render/scripts/verify-chunks.ts <module.ts> [workers] [first-last]
 */
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadComposition, moduleSource, outputGeometry, parseFrameRange, render } from '../src/index.ts';
import { frameTimes, streamFrameHashes } from '../test/media.ts';

const [moduleArg, workersArg = '2', framesArg] = process.argv.slice(2);
if (moduleArg === undefined) {
  process.stderr.write('Usage: node packages/render/scripts/verify-chunks.ts <module.ts> [workers] [first-last]\n');
  process.exit(2);
}
const modulePath = resolve(moduleArg);
const workers = Number(workersArg);
const out = fileURLToPath(new URL('../../../out/verify-chunks/', import.meta.url));
mkdirSync(out, { recursive: true });

const source = moduleSource(modulePath);
const ir = await loadComposition(source);
const { width, height, frameCount } = outputGeometry(ir);
const range = framesArg === undefined ? { start: 0, end: frameCount } : parseFrameRange(framesArg, frameCount);
const frames = [range.start, range.end - 1] as const;
const common = { quality: { lossless: true }, hashes: true, frames, assets: { baseDir: dirname(modulePath) } };

const one = await render(source, { ...common, output: join(out, 'one.mp4'), workers: 1 });
const many = await render(source, { ...common, output: join(out, `w${workers}.mp4`), workers });
const decodedOne = await streamFrameHashes(one.output, width * height * 4);
const decodedMany = await streamFrameHashes(many.output, width * height * 4);
const times = await frameTimes(many.output);
const step = ir.fps.den / ir.fps.num;
const maxTimeError = Math.max(...times.map((t, i) => Math.abs(t - i * step)));
const rendered = one.hashes ?? [];
const report = {
  module: moduleArg,
  frames: range.end - range.start,
  workers,
  encoder: one.encoder.encoder,
  renderedEqual: JSON.stringify(rendered) === JSON.stringify(many.hashes),
  decodedOneEqualsRendered: JSON.stringify(decodedOne) === JSON.stringify(rendered),
  decodedManyEqualsRendered: JSON.stringify(decodedMany) === JSON.stringify(rendered),
  decodedCounts: [decodedOne.length, decodedMany.length],
  distinctFrames: new Set(rendered).size,
  maxTimestampErrorMs: maxTimeError * 1000,
  msPerFrame: { one: one.msPerFrame, many: many.msPerFrame },
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
const ok =
  report.renderedEqual &&
  report.decodedOneEqualsRendered &&
  report.decodedManyEqualsRendered &&
  decodedMany.length === rendered.length &&
  report.maxTimestampErrorMs < 1;
process.exit(ok ? 0 : 1);
