/**
 * Narrates the cue script of each narrated example of batch A with the fake
 * provider (formant synthesis, nobody's voice) and writes
 * `<example>/assets/narration.wav` and `narration.json`. The bytes are the
 * same on every run, and a test checks the committed files against them.
 *
 * Run: node examples/gallery/make-narration-a.ts [quadratic] [triangle-ar] [vertical-short]
 *
 * For a real voice, narrate the same script through a provider module instead:
 *   omni voice <example>/script.txt -o <example>/assets/narration.wav --provider module:<path> --lang <en|ar>
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fakeProvider, type NarrationResult, narrate } from '@omni/speech';
import { writeNarration } from '@omni/speech/node';
import { NARRATION_RATE, NARRATIONS } from './kit-a.ts';

export type NarratedName = keyof typeof NARRATIONS;

export const exampleDir = (name: string): URL => new URL(`./${name}/`, import.meta.url);

/** The cue script of an example. */
export const scriptOf = (name: NarratedName): string => readFileSync(new URL('script.txt', exampleDir(name)), 'utf8');

/** The narration the fake provider makes of an example's script. */
export function makeNarration(name: NarratedName): Promise<NarrationResult> {
  const { lang, voice, speed } = NARRATIONS[name];
  return narrate(scriptOf(name), {
    provider: fakeProvider({ sampleRate: NARRATION_RATE }),
    lang,
    voice,
    speed,
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const names = (process.argv.slice(2).length > 0 ? process.argv.slice(2) : Object.keys(NARRATIONS)) as NarratedName[];
  for (const name of names) {
    const written = await writeNarration(
      await makeNarration(name),
      fileURLToPath(new URL('assets/narration.wav', exampleDir(name))),
    );
    process.stdout.write(
      `${name}: ${written.duration.toFixed(2)} s, ${written.words.length} words, ${written.cues.length} cues\n`,
    );
  }
}
