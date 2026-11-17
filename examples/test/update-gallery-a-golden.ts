/**
 * Re-record the golden frame hashes of gallery batch A: look at the frames first.
 * Run: node examples/test/update-gallery-a-golden.ts [quadratic] [triangle-ar] [kinetic-title] [vertical-short]
 */
import { GALLERY_A, galleryDir, galleryGolden } from './gallery-a-golden.ts';
import { hashFrames, writeGolden } from './golden.ts';

const wanted = process.argv.slice(2);
for (const example of GALLERY_A) {
  if (wanted.length > 0 && !wanted.includes(example.name)) continue;
  const frames = await hashFrames(await example.load(), example.frames, galleryDir(example.name));
  writeGolden(galleryGolden(example.name), frames);
  process.stdout.write(`${example.name}: recorded frames ${example.frames.join(', ')}\n`);
}
