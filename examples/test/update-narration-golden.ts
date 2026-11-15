/**
 * Re-record the speech scene's golden frame hashes and mix hashes (English
 * and Arabic). Only do this after looking at frame sheets, listening to the
 * mixes, and deciding the change is intended.
 *
 * Run: pnpm -F @omni/examples golden:narration
 */
import narration, { arabic } from '../spine/narration.ts';
import { environment, goldenPath } from './golden.ts';
import { sceneGolden, writeNarrationGolden } from './narration-golden.ts';

writeNarrationGolden({
  scene: narration.id,
  recordedWith: environment(),
  en: await sceneGolden(narration),
  ar: await sceneGolden(arabic),
});
process.stdout.write(`Wrote ${goldenPath('spine-narration')}\n`);
