/**
 * Narrates the showreel's scripts (`scripts/<id>.txt`) with the owner's designed presenter voice on the expressive
 * model, through the voice provider module named by SHOWREEL_VOICE_MODULE. Word times are snapped to the audio's
 * onsets. Output: `out/showreel/narration/<id>.wav`, copied with its timings to `data/narration/<id>.wav` and `.json` (committed).
 * A script is narrated again only when it changed. Refuses to start above `--max-usd` (default 0.1).
 *
 *   SHOWREEL_VOICE_MODULE=module:/abs/path/to/provider.ts node examples/showreel/narrate.ts [id ...]
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadProvider, narrateToFile } from '@omni/speech/node';

const here = (path: string): string => fileURLToPath(new URL(`./${path}`, import.meta.url));
const wavDir = fileURLToPath(new URL('../../out/showreel/narration/', import.meta.url));
mkdirSync(wavDir, { recursive: true });
mkdirSync(here('data/narration'), { recursive: true });

const args = process.argv.slice(2);
const maxAt = args.indexOf('--max-usd');
const maxUsd = maxAt >= 0 ? Number(args[maxAt + 1]) : 0.1;
const ids = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--max-usd');
const spec = process.env.SHOWREEL_VOICE_MODULE ?? '';
if (!spec.startsWith('module:'))
  throw new Error('Set SHOWREEL_VOICE_MODULE=module:<absolute path of a provider module>.');
/** The owner's designed presenter voice, approved by ear for explainers. */
const VOICE = { lang: 'en', voice: '73f0ca370b444f75b9bc06149b633814', model: 'expressive', speed: 1.04 } as const;

const all = readdirSync(here('scripts'))
  .filter((f) => f.endsWith('.txt'))
  .map((f) => f.slice(0, -4))
  .sort();
const wanted = ids.length === 0 ? all : ids;
const keyOf = (script: string) =>
  createHash('sha256')
    .update(JSON.stringify({ script, ...VOICE }))
    .digest('hex')
    .slice(0, 16);
const scriptOf = (id: string) => readFileSync(here(`scripts/${id}.txt`), 'utf8').trim();
const todo = wanted.filter((id) => {
  const key = `${wavDir}${id}.key`;
  return !(existsSync(key) && readFileSync(key, 'utf8') === keyOf(scriptOf(id)) && existsSync(`${wavDir}${id}.wav`));
});
const bytes = todo.reduce((n, id) => n + Buffer.byteLength(scriptOf(id)), 0);
const estimate = (bytes / 1e6) * 25;
console.log(
  `${todo.length} of ${wanted.length} scripts to narrate, ${bytes} bytes, estimate USD ${estimate.toFixed(4)}`,
);
if (estimate > maxUsd) throw new Error(`The estimate is over --max-usd ${maxUsd}.`);

for (const id of todo) {
  process.env.VOICE_BRIDGE_REASON = `T37 showreel narration ${id}`;
  const provider = await loadProvider(spec, { voice: VOICE.voice, options: { model: VOICE.model } });
  const written = await narrateToFile(scriptOf(id), `${wavDir}${id}.wav`, {
    provider,
    lang: VOICE.lang,
    voice: VOICE.voice,
    speed: VOICE.speed,
    snapToOnsets: { maxShiftMs: 2000 },
  });
  writeFileSync(`${wavDir}${id}.key`, keyOf(scriptOf(id)));
  copyFileSync(written.json, here(`data/narration/${id}.json`));
  copyFileSync(`${wavDir}${id}.wav`, here(`data/narration/${id}.wav`));
  console.log(`${id}: ${written.duration.toFixed(2)} s, ${written.words.length} words`);
}
