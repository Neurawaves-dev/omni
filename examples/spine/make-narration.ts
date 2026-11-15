/**
 * Generates the narrations of the speech reference scene with the fake
 * provider: assets/narration-en.wav and its JSON (words, cues, markers), and
 * the Arabic re-voicing through the fake translator, assets/narration-ar.wav
 * and its JSON. Formant synthesis, not a recording or anyone's voice; the
 * bytes are the same on every run, and a test checks the committed files.
 *
 * Run: pnpm -F @omni/examples make:narration
 */
import { fileURLToPath } from 'node:url';
import { writeNarration } from '@omni/speech/node';
import { makeNarrations } from './narration-script.ts';

export const NARRATION_EN = fileURLToPath(new URL('./assets/narration-en.wav', import.meta.url));
export const NARRATION_AR = fileURLToPath(new URL('./assets/narration-ar.wav', import.meta.url));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { en, ar } = await makeNarrations();
  for (const [narration, path] of [
    [en, NARRATION_EN],
    [ar, NARRATION_AR],
  ] as const) {
    const written = await writeNarration(narration, path);
    process.stdout.write(
      `Wrote ${written.wav} and ${written.json} (${written.duration.toFixed(2)} s, ${written.words.length} words, ${written.cues.length} cues)\n`,
    );
  }
}
