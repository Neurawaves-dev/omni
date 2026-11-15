/**
 * Re-record the sound scene's golden frame hashes and mix hash. Only do this
 * after looking at a frame sheet and listening to the mix, and deciding the
 * change is intended.
 *
 * Run: pnpm -F @omni/examples golden:sound
 */
import sound from '../spine/sound.ts';
import { goldenPath } from './golden.ts';
import { soundGolden, writeSoundGolden } from './sound-golden.ts';

writeSoundGolden(await soundGolden(sound));
process.stdout.write(`Wrote ${goldenPath('spine-sound')}\n`);
