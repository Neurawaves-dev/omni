/**
 * Builds the demo film from its parts (T35b), one heavy process at a time:
 *
 *   1. every scene in `timeline.ts` is rendered to `out/demo/scenes/<scene>.mp4` with `omni render --workers 1`
 *      (a scene whose file exists is skipped unless it is named in `--only` or `--force` is given);
 *   2. the sound is mixed from `audio.ts` to `out/demo/mix.wav`, normalized to -14 LUFS;
 *   3. the scenes are joined without re-encoding and the mix is added (AAC), as `out/demo/omni-demo.mp4`;
 *   4. a frame sheet of the finished film is drawn to `examples/demo/sheet.png` (committed);
 *   5. the captions of every scene go to `out/demo/omni-demo.srt` on the film's clock.
 *
 *   node examples/demo/build.ts [--only s1-problem,s3-loop] [--force] [--skip-render] [--skip-audio]
 *
 * Needs the narration (`capture/narrate.ts`), the footage (`capture/studio.ts`, `capture/hosted.ts`), the terminal
 * output (`capture/terminal.ts`) and the gallery stills (`capture/gallery.ts`) in place, and ffmpeg.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildCaptions, toSrt } from '@omni/speech';
import { LEAD, narrationData, schedule, UNITS, type UnitId } from './timeline.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const omni = `${root}packages/agent/bin/omni.ts`;
const out = `${root}out/demo/`;
const scenes = `${out}scenes/`;
mkdirSync(scenes, { recursive: true });

const args = process.argv.slice(2);
const flag = (name: string): boolean => args.includes(`--${name}`);
const onlyAt = args.indexOf('--only');
const only = onlyAt >= 0 ? (args[onlyAt + 1] ?? '').split(',').filter((s) => s !== '') : [];

function run(command: string, argv: string[], what: string): void {
  const started = Date.now();
  const result = spawnSync(command, argv, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] });
  if (result.status !== 0) throw new Error(`${what} failed (exit ${result.status}).`);
  console.log(`${what}: ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

if (!flag('skip-render')) {
  for (const { id } of UNITS) {
    const file = `${scenes}${id}.mp4`;
    const wanted = only.length > 0 ? only.includes(id) : flag('force') || !existsSync(file);
    if (!wanted) continue;
    run(
      process.execPath,
      [omni, 'render', `examples/demo/scenes/${id}.ts`, '-o', file, '--workers', '1', '--yes'],
      `render ${id}`,
    );
  }
}

if (!flag('skip-audio')) {
  run(process.execPath, [omni, 'render', 'examples/demo/audio.ts', '-o', `${out}mix.wav`, '--yes'], 'mix the sound');
}

// The scenes joined as they are, with the mix under them.
const list = UNITS.map(({ id }) => `file '${scenes}${id}.mp4'`).join('\n');
writeFileSync(`${out}scenes.txt`, `${list}\n`);
run(
  'ffmpeg',
  [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    `${out}scenes.txt`,
    '-i',
    `${out}mix.wav`,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-shortest',
    '-movflags',
    '+faststart',
    `${out}omni-demo.mp4`,
  ],
  'join the scenes with the mix',
);

// The frame sheet of the finished film: one frame near the key moment of every scene, and three more where
// the film does something a single frame of its scene would miss. This one file is committed.
const { starts: sceneStarts } = schedule();
const keys = (
  JSON.parse(readFileSync(`${root}examples/demo/storyboard.json`, 'utf8')) as {
    scenes: { id: string; keyAt: number }[];
  }
).scenes;
const sheetTimes = [
  ...keys.map((s) => (sceneStarts[s.id as UnitId] ?? 0) + s.keyAt),
  (sceneStarts['s3-loop'] ?? 0) + 7,
  (sceneStarts['s5b-lesson-en-visuals'] ?? 0) + 2.5,
  (sceneStarts['s7-kiro'] ?? 0) + 9,
]
  .sort((a, b) => a - b)
  .map((t) => t.toFixed(2))
  .join(',');
run(
  process.execPath,
  [
    omni,
    'sheet',
    `${out}omni-demo.mp4`,
    '--at',
    sheetTimes,
    '--cols',
    '4',
    '--width',
    '480',
    '-o',
    'examples/demo/sheet.png',
  ],
  'frame sheet of the film',
);

// Captions on the film's clock: each scene's captions as the burned-in node groups them, moved to the scene's start.
const { starts } = schedule();
const captions = UNITS.flatMap(({ id }) => {
  const words = narrationData(id as UnitId).words.map((w) => ({ text: w.text, start: w.start, end: w.end }));
  const offset = (starts[id] ?? 0) + LEAD;
  return buildCaptions(words, { maxChars: 62, maxLines: 2 }).map((c) => ({
    ...c,
    start: c.start + offset,
    end: c.end + offset,
  }));
});
writeFileSync(`${out}omni-demo.srt`, toSrt(captions));
console.log(`captions: ${captions.length} cues in ${out}omni-demo.srt`);
