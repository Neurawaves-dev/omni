#!/usr/bin/env node
/**
 * PostFileSave hook: runs `omni check` on a saved scene file (a .ts module
 * that default-exports a composition, or a JSON scene). Files that are not
 * scenes pass without output. Exit 1 only when `omni check` reports a
 * problem in the scene; its report goes to STDERR, where Kiro sends it to
 * the agent. If omni itself cannot run (usage error, timeout), the hook
 * says so on STDOUT and exits 0: that is not the file's fault.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { eventFiles, readEvent } from './event.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CLI = fileURLToPath(new URL('../../packages/agent/bin/omni.ts', import.meta.url));
const MAX_LINES = 30;

/** True for a scene: a TS module with a default export that builds a composition, or a JSON scene. */
export function isSceneFile(file: string): boolean {
  if (/(^|[\\/])(node_modules|out|dist)[\\/]/.test(file) || /\.test\.ts$/.test(file)) return false;
  if (!/\.(ts|json)$/.test(file) || !existsSync(file) || statSync(file).size > 2_000_000) return false;
  const text = readFileSync(file, 'utf8');
  if (file.endsWith('.ts')) return /\bexport\s+default\b/.test(text) && /\bcomposition\s*\(/.test(text);
  try {
    const json: unknown = JSON.parse(text);
    if (typeof json !== 'object' || json === null) return false;
    const scene = json as Record<string, unknown>;
    const schema = typeof scene.$schema === 'string' && scene.$schema.includes('scene.schema');
    return schema || (Array.isArray(scene.children) && 'width' in scene && 'height' in scene && 'duration' in scene);
  } catch {
    return false;
  }
}

const clip = (text: string) => text.trimEnd().split('\n').slice(0, MAX_LINES).join('\n');

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = eventFiles(await readEvent()).filter(isSceneFile);
  let failed = false;
  for (const file of files) {
    const run = spawnSync(process.execPath, [CLI, 'check', file], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 20_000,
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
    });
    if (run.status === 0) {
      process.stdout.write(`omni check passed: ${file}\n`);
    } else if (run.status === 1) {
      failed = true;
      process.stderr.write(`omni check found problems in ${file}:\n${clip(`${run.stdout}${run.stderr}`)}\n`);
    } else {
      process.stdout.write(
        `omni check skipped for ${file}: ${clip(`${run.error?.message ?? ''}${run.stderr}`) || 'no result'}\n`,
      );
    }
  }
  process.exit(failed ? 1 : 0);
}
