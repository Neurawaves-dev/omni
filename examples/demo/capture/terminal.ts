/**
 * Runs the four commands of the demo's agent-loop scene for real, from `examples/demo`, and writes what they print
 * to `data/terminal.json`; the terminal scene types the commands and pastes this output, so nothing on screen is
 * made up. `omni sheet` also writes `data/loop-sheet.png`, which the scene slides in.
 *
 *   node examples/demo/capture/terminal.ts
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('..', import.meta.url));
const bin = fileURLToPath(new URL('../../../packages/agent/bin/omni.ts', import.meta.url));

/** What the viewer sees typed, and the arguments it stands for. */
export const COMMANDS: readonly { shown: string; args: string[]; cwd?: string }[] = [
  { shown: 'omni check loop/draft.ts', args: ['check', 'loop/draft.ts'] },
  { shown: 'omni check loop/fixed.ts', args: ['check', 'loop/fixed.ts'] },
  {
    shown: 'omni sheet loop/fixed.ts --frames 6 --cols 3 -o data/loop-sheet.png',
    args: ['sheet', 'loop/fixed.ts', '--frames', '6', '--cols', '3', '--width', '480', '-o', 'data/loop-sheet.png'],
  },
  { shown: 'omni inspect loop/fixed.ts --at 1.5', args: ['inspect', 'loop/fixed.ts', '--at', '1.5'] },
  {
    // The gallery piece the code scene shows being rendered, run from its own folder.
    shown: 'omni render scene.ts -o title.mp4 --workers 1',
    args: ['render', 'scene.ts', '-o', 'out/title.mp4', '--workers', '1', '--yes'],
    cwd: '../gallery/kinetic-title',
  },
];

const results = COMMANDS.map(({ shown, args, cwd }) => {
  mkdirSync(resolve(here, cwd ?? '.', 'out'), { recursive: true });
  const run = spawnSync(process.execPath, [bin, ...args], {
    cwd: cwd === undefined ? here : resolve(here, cwd),
    encoding: 'utf8',
  });
  const text = `${run.stdout}${run.stderr}`.replace(/\n+$/, '');
  return { shown: shown, exit: run.status ?? -1, lines: text.split('\n') };
});
writeFileSync(`${here}data/terminal.json`, `${JSON.stringify({ commands: results }, null, 1)}\n`);
for (const r of results) console.log(`${r.shown} -> exit ${r.exit}, ${r.lines.length} lines`);
