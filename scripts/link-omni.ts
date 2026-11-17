#!/usr/bin/env node
/**
 * Puts `omni` on the PATH without root: writes a small launcher script into
 * a folder the user owns, by default ~/.local/bin (OMNI_BIN_DIR picks another).
 * The Kiro power's mcp.json starts `omni mcp`, so it needs this once per
 * checkout. Usage: pnpm omni:link   |   pnpm omni:link -- --remove
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MARK = '# omni launcher (pnpm omni:link)';

/** The folder the launcher goes into. */
export function binDir(env: Record<string, string | undefined> = process.env): string {
  return resolve((env.OMNI_BIN_DIR || undefined) ?? join(env.HOME ?? homedir(), '.local', 'bin'));
}

/** The launcher text: Node runs the checkout's CLI directly (type stripping), from any working folder. */
export function launcher(root = ROOT): string {
  const cli = join(root, 'packages', 'agent', 'bin', 'omni.ts');
  return `#!/bin/sh\n${MARK}\nexec node "${cli}" "$@"\n`;
}

export type LinkResult = { file: string; action: 'written' | 'removed' | 'absent' | 'foreign'; onPath: boolean };

/** Write (or remove) the launcher. Never replaces a file that is not ours. */
export function link(options: { dir: string; remove?: boolean; root?: string; pathVar?: string }): LinkResult {
  const file = join(options.dir, 'omni');
  const onPath = (options.pathVar ?? '').split(delimiter).some((p) => p !== '' && resolve(p) === resolve(options.dir));
  const ours = existsSync(file) && readFileSync(file, 'utf8').includes(MARK);
  if (existsSync(file) && !ours) return { file, action: 'foreign', onPath };
  if (options.remove) {
    if (!ours) return { file, action: 'absent', onPath };
    rmSync(file);
    return { file, action: 'removed', onPath };
  }
  mkdirSync(options.dir, { recursive: true });
  writeFileSync(file, launcher(options.root));
  chmodSync(file, 0o755);
  return { file, action: 'written', onPath };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = link({ dir: binDir(), remove: process.argv.includes('--remove'), pathVar: process.env.PATH ?? '' });
  if (result.action === 'foreign') {
    console.error(`omni link: ${result.file} exists and is not an Omni launcher; remove it or set OMNI_BIN_DIR.`);
    process.exit(1);
  }
  console.log(`omni link: ${result.action} ${result.file}`);
  if (result.action === 'written' && !result.onPath) {
    console.log(`${join(result.file, '..')} is not on your PATH. Add: export PATH="${join(result.file, '..')}:$PATH"`);
  }
}
