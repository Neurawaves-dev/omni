/**
 * Narrates the demo's cue scripts (`../scripts/<scene>.txt`) in English, one file per scene, with a Neurawaves
 * house voice through the private voice bridge, a provider module whose path comes from `DEMO_VOICE_MODULE`. Word
 * times are snapped to the audio's onsets (`snapToOnsets`, the setting the recorded-voice measurements in
 * docs/agents/speech.md call for), so a cue lands within a few tens of milliseconds of its word.
 *
 * A scene is narrated again only when its script, voice or settings changed (a key beside the audio), so a fixed
 * line costs one request, not the whole film. Output: `out/demo/narration/<scene>.wav` (not committed) and
 * `data/narration/<scene>.json` (committed: the words, cues and timings the scenes pin to).
 *
 *   DEMO_VOICE_MODULE=module:/abs/path/to/the/bridge/src/index.ts node examples/demo/capture/narrate.ts [scene ...] [--max-usd 0.25]
 *
 * The bridge logs every call in its own spend log; this script also refuses to start when its estimate (USD 15 per
 * million bytes of text, the standard model) is over `--max-usd`.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadProvider, narrateToFile } from '@omni/speech/node';

const here = (path: string): string => fileURLToPath(new URL(`../${path}`, import.meta.url));
const wavDir = fileURLToPath(new URL('../../../out/demo/narration/', import.meta.url));
const dataDir = here('data/narration/');
mkdirSync(wavDir, { recursive: true });
mkdirSync(dataDir, { recursive: true });

const args = process.argv.slice(2);
const maxAt = args.indexOf('--max-usd');
const maxUsd = maxAt >= 0 ? Number(args[maxAt + 1]) : 0.25;
const ids = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--max-usd');
const spec = process.env.DEMO_VOICE_MODULE ?? '';
if (!spec.startsWith('module:'))
  throw new Error('Set DEMO_VOICE_MODULE=module:<absolute path of the voice bridge module>.');

/** The voice settings of the whole film. Changing one narrates every scene again. */
export const VOICE = { lang: 'en', model: 'standard', speed: 0.75, snap: { maxShiftMs: 2000 } } as const;

const all = readdirSync(here('scripts'))
  .filter((f) => f.endsWith('.txt'))
  .map((f) => f.slice(0, -4))
  .sort();
const wanted = ids.length === 0 ? all : ids;
const keyOf = (script: string): string =>
  createHash('sha256')
    .update(
      JSON.stringify({
        script,
        ...VOICE,
        provider: spec.replace(/^.*\//, ''),
        mock: process.env.VOICE_BRIDGE_MOCK === '1',
      }),
    )
    .digest('hex')
    .slice(0, 16);

const todo = wanted.filter((id) => {
  const script = readFileSync(here(`scripts/${id}.txt`), 'utf8').trim();
  const keyFile = `${wavDir}${id}.key`;
  return !(existsSync(keyFile) && readFileSync(keyFile, 'utf8') === keyOf(script) && existsSync(`${wavDir}${id}.wav`));
});
const bytes = todo.reduce((n, id) => n + Buffer.byteLength(readFileSync(here(`scripts/${id}.txt`), 'utf8')), 0);
const estimate = (bytes / 1e6) * 15;
console.log(
  `${todo.length} of ${wanted.length} scenes to narrate, about ${bytes} bytes, estimate USD ${estimate.toFixed(4)}`,
);
if (estimate > maxUsd) throw new Error(`The estimate is over --max-usd ${maxUsd}.`);

for (const id of todo) {
  const script = readFileSync(here(`scripts/${id}.txt`), 'utf8').trim();
  process.env.VOICE_BRIDGE_REASON = `T35b narration ${id}`;
  const provider = await loadProvider(spec, { options: { model: VOICE.model } });
  const written = await narrateToFile(script, `${wavDir}${id}.wav`, {
    provider,
    lang: VOICE.lang,
    speed: VOICE.speed,
    snapToOnsets: VOICE.snap,
  });
  writeFileSync(`${wavDir}${id}.key`, keyOf(script));
  copyFileSync(written.json, `${dataDir}${id}.json`);
  console.log(`${id}: ${written.duration.toFixed(2)} s, ${written.words.length} words, ${written.cues.length} cues`);
}
