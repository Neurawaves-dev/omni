#!/usr/bin/env node
/**
 * PostFileSave guard: fails when a saved file names a voice vendor or holds a
 * key pattern. It uses the same rules as `pnpm check:secrets` and the
 * studio's bundle guard (scripts/scan-patterns.ts), so the vendor names are
 * built from parts there and not spelled here. The report names the line and
 * the rule, never the matched text. Files that are meant to hold keys
 * (.env, .dev.vars, key files), lock files, binaries and files over 5 MB
 * are skipped; the guard never opens a credential store.
 */
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { SECRET_RULES, scanText, vendorRules } from '../scan-patterns.ts';
import { eventFiles, readEvent } from './event.ts';

const MAX_BYTES = 5_000_000;
const SKIP_DIR = /(^|[\\/])(node_modules|\.git|dist|out|\.wrangler|\.omni)[\\/]/;
const SKIP_NAME = /^(pnpm-lock\.yaml|package-lock\.json|\.env.*|\.dev\.vars.*|.*\.(pem|key|p12|pfx))$/i;
const BINARY = /\.(png|jpe?g|gif|webp|ico|wasm|woff2?|ttf|otf|mp[34]|wav|ogg|opus|webm|flac|zip|gz|pdf|onnx|bin)$/i;

export type GuardProblem = { line: number; reason: string };

/** What is wrong with a saved file's text, one entry per line and rule; the matched text is never returned. */
export function guardText(text: string, env: Record<string, string | undefined> = process.env): GuardProblem[] {
  const findings = scanText(text, 'file', [...SECRET_RULES, ...vendorRules(env)]);
  return findings.map((f) => ({
    line: f.line,
    reason: f.rule === 'vendor-name' ? 'names a voice vendor (write "Neurawaves")' : `looks like a key (${f.rule})`,
  }));
}

/** True when the guard should read this file at all. */
export function isGuarded(file: string): boolean {
  if (SKIP_DIR.test(file) || SKIP_NAME.test(basename(file)) || BINARY.test(file)) return false;
  try {
    const stat = statSync(file);
    return stat.isFile() && stat.size <= MAX_BYTES;
  } catch {
    return false;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let bad = 0;
  for (const file of eventFiles(await readEvent()).filter(isGuarded)) {
    const bytes = readFileSync(file);
    if (bytes.subarray(0, 8192).includes(0)) continue;
    for (const problem of guardText(bytes.toString('utf8'))) {
      bad++;
      process.stderr.write(`${file}:${problem.line}: ${problem.reason}\n`);
    }
  }
  if (bad > 0) process.stderr.write('Remove it before going on; keys belong in the environment or a Worker secret.\n');
  process.exit(bad > 0 ? 1 : 0);
}
