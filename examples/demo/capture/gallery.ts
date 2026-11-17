/**
 * Draws one still of each of the eight gallery pieces with `omni stills` (their own scenes, at a moment where
 * something is on screen) into `out/demo/gallery/<piece>.png`, 640 px wide. The gallery wall of the demo shows them.
 *
 *   node examples/demo/capture/gallery.ts
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const bin = `${root}packages/agent/bin/omni.ts`;
const out = `${root}out/demo/gallery/`;
mkdirSync(out, { recursive: true });

/** Piece, the second at which its still is drawn, its theme (for the label), and the still's size in pixels. */
export const PIECES = [
  ['quadratic', 20, 'chalk', [640, 360]],
  ['triangle-ar', 18, 'paper', [640, 360]],
  ['kinetic-title', 8.5, 'swiss', [640, 360]],
  ['vertical-short', 11, 'playful', [640, 1138]],
  ['data-story', 8.5, 'newsroom', [640, 360]],
  ['terminal-explainer', 14.9, 'terminal', [640, 360]],
  ['blueprint-system', 11.5, 'blueprint', [640, 360]],
  ['sound-logo', 5, 'noir', [640, 360]],
] as const;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [name, at] of PIECES) {
    const run = spawnSync(
      process.execPath,
      [bin, 'stills', `${root}examples/gallery/${name}/scene.ts`, '--at', String(at), '--width', '640', '-o', out],
      { encoding: 'utf8' },
    );
    if (run.status !== 0) throw new Error(`${name}: ${run.stdout}${run.stderr}`);
    const made = readdirSync(out).find((f) => f.startsWith(`gallery-${name}-`) && f.endsWith('.png'));
    if (made === undefined) throw new Error(`No still for ${name}.`);
    renameSync(`${out}${made}`, `${out}${name}.png`);
    console.log(`${name} at ${at} s -> ${out}${name}.png`);
  }
}
