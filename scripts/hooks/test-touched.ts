#!/usr/bin/env node
/**
 * Stop hook: runs the tests of the packages that have uncommitted changes,
 * one package at a time (the machine runs one heavy process at a time).
 *   test-touched.ts            run the tests; exit 1 only when a package's tests fail
 *   test-touched.ts --confirm  the hook's confirmCommand: prints { "skip": true } when no package
 *                              is touched, else the question to ask, as JSON on STDOUT
 * Touched means git status lists a file under a workspace package (packages/*,
 * packages/packs/*, apps/*, examples, kiro) whose package.json has a test script.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const MAX_TAIL = 40;

/** Workspace package folders (relative to `root`) that own any of the changed files and have a test script. */
export function touchedPackages(changed: string[], root = ROOT): string[] {
  const found = new Set<string>();
  for (const file of changed) {
    // The hook scripts, the launcher and the Kiro files are tested by the kiro package.
    if (/^(scripts\/hooks\/|scripts\/link-omni\.ts$|\.kiro\/hooks\/)/.test(file)) {
      if (existsSync(join(root, 'kiro', 'package.json'))) found.add('kiro');
      continue;
    }
    const parts = file.split('/');
    const candidates = [parts.slice(0, 3), parts.slice(0, 2), parts.slice(0, 1)]
      .filter((p) => p.length < parts.length)
      .map((p) => p.join('/'));
    for (const dir of candidates) {
      const manifest = join(root, dir, 'package.json');
      if (!existsSync(manifest)) continue;
      const scripts = (JSON.parse(readFileSync(manifest, 'utf8')) as { scripts?: Record<string, string> }).scripts;
      if (scripts?.test !== undefined) found.add(dir);
      break;
    }
  }
  return [...found].sort();
}

/** Paths git reports as changed or untracked (not ignored), relative to the repo root. */
export function changedFiles(root = ROOT): string[] {
  const out = execFileSync('git', ['status', '--porcelain', '-z', '--untracked-files=all'], {
    cwd: root,
    encoding: 'utf8',
  });
  return out
    .split('\0')
    .filter((entry) => entry.length > 3)
    .map((entry) => entry.slice(3));
}

/** What the hook's confirmCommand prints: `{ skip: true }` for no touched package, else the question and options. */
export function confirmFor(packages: string[]): object {
  if (packages.length === 0) return { skip: true };
  return {
    question: `Run the tests of ${packages.join(', ')}?`,
    options: [
      { id: 'run', label: 'Yes, run them', run: true },
      { id: 'skip', label: 'Not now', run: false },
    ],
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const packages = touchedPackages(changedFiles());
  if (process.argv.includes('--confirm')) {
    process.stdout.write(JSON.stringify(confirmFor(packages)));
    process.exit(0);
  }
  const failed: string[] = [];
  for (const dir of packages) {
    const run = spawnSync('pnpm', ['-C', dir, 'test'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (run.status === 0) continue;
    failed.push(dir);
    const tail = `${run.stdout}${run.stderr}`.trimEnd().split('\n').slice(-MAX_TAIL).join('\n');
    process.stderr.write(`tests failed in ${dir}:\n${tail}\n`);
  }
  if (failed.length === 0) process.stdout.write(packages.length === 0 ? '' : `tests passed: ${packages.join(', ')}\n`);
  process.exit(failed.length > 0 ? 1 : 0);
}
