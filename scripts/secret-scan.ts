#!/usr/bin/env node
/**
 * Repo-wide secret scan (R26.1). Scans every file git tracks or would track
 * (untracked files that .gitignore does not exclude) for key formats and
 * secret-looking assignments, and exits 1 with each finding masked. Binary
 * files are skipped. Usage: pnpm check:secrets  [-- <file> ...to scan only those]
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Finding, SECRET_RULES, scanText } from './scan-patterns.ts';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MAX_BYTES = 5_000_000;
const BINARY = /\.(png|jpe?g|gif|webp|ico|wasm|woff2?|ttf|otf|mp[34]|wav|ogg|opus|webm|flac|zip|gz|pdf|onnx|bin)$/i;

/** Files git tracks or would track, relative to the repo root. */
export function repoFiles(root = ROOT): string[] {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return [...new Set(out.split('\0').filter((f) => f !== ''))];
}

/** Secret findings in the given files (paths relative to `root`, or absolute). */
export function scanFiles(files: string[], root = ROOT): Finding[] {
  const findings: Finding[] = [];
  for (const file of files) {
    if (BINARY.test(file)) continue;
    const path = file.startsWith('/') ? file : join(root, file);
    let size: number;
    try {
      size = statSync(path).size;
    } catch {
      continue; // Deleted in the working tree.
    }
    if (size > MAX_BYTES) continue;
    const bytes = readFileSync(path);
    if (bytes.subarray(0, 8192).includes(0)) continue;
    findings.push(...scanText(bytes.toString('utf8'), file, SECRET_RULES));
  }
  return findings;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const only = process.argv.slice(2).filter((a) => a !== '--');
  const files = only.length > 0 ? only : repoFiles();
  const findings = scanFiles(files);
  for (const f of findings) console.error(`${f.source}:${f.line}: ${f.rule}: ${f.excerpt}`);
  console.log(`secret scan: ${files.length} files, ${findings.length} finding${findings.length === 1 ? '' : 's'}.`);
  process.exit(findings.length === 0 ? 0 : 1);
}
