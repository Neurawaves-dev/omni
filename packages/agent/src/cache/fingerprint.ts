/**
 * What a cached result depends on besides its inputs: the code that made it.
 * Omni packages share the version `0.0.0` during development, so a version
 * alone would never invalidate anything; the fingerprint hashes the packages'
 * own files (sources, `package.json`, the font manifest) next to their
 * versions. Tests, READMEs and font binaries (pinned by the manifest's
 * SHA-256) are left out.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashJson } from '@omni/core';
import { fileDigest } from './digest.ts';

const SKIP_DIRS = new Set([
  'node_modules',
  'test',
  'tests',
  'scripts',
  'schema',
  'out',
  'dist',
  'coverage',
  'fonts',
  'assets',
  'fixtures',
  'bin',
]);
const KEEP_EXTENSIONS = new Set(['.ts', '.mts', '.js', '.mjs', '.cjs', '.json']);
const isTest = (name: string): boolean => /\.(test|prop\.test|spec)\.[a-z]+$/.test(name);

export type PackageFingerprint = { name: string; version: string; files: number; hash: string };

/** The folder that holds the Omni packages next to `@omni/agent`: `packages/` in the checkout, `node_modules/@omni/` installed. */
const PACKAGES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function filesOf(dir: string, out: string[]): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) filesOf(path, out);
    } else if (KEEP_EXTENSIONS.has(extname(entry.name)) && !isTest(entry.name)) out.push(path);
  }
  return out;
}

/** The fingerprint of one package folder. */
export function fingerprintPackage(dir: string): PackageFingerprint {
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string; version?: string };
  const files = filesOf(dir, []);
  const fonts = join(dir, 'fonts', 'manifest.json');
  if (existsSync(fonts)) files.push(fonts);
  const parts = files.map((file) => [relative(dir, file), fileDigest(file)] as const);
  return {
    name: manifest.name,
    version: manifest.version ?? '0.0.0',
    files: files.length,
    hash: hashJson(parts),
  };
}

function omniPackageDirs(root: string): string[] {
  const dirs: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const dir = join(root, entry.name);
    if (existsSync(join(dir, 'package.json'))) {
      const name = (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string }).name;
      if (typeof name === 'string' && name.startsWith('@omni/')) dirs.push(dir);
    } else if (entry.name === 'packs' && statSync(dir).isDirectory()) dirs.push(...omniPackageDirs(dir));
  }
  return dirs;
}

let all: PackageFingerprint[] | undefined;

/** Every Omni package next to the agent, fingerprinted once per process. */
export function omniPackages(): PackageFingerprint[] {
  all ??= omniPackageDirs(PACKAGES_DIR)
    .map(fingerprintPackage)
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  return all;
}

/** One package's fingerprint by name, for example `@omni/speech`. */
export function packageFingerprint(name: string): PackageFingerprint {
  const found = omniPackages().find((p) => p.name === name);
  if (found === undefined) {
    throw new Error(`The package ${name} is not next to @omni/agent in ${PACKAGES_DIR}.`);
  }
  return found;
}

/** One hash for the whole engine: every Omni package's name, version and files. */
export function engineFingerprint(): { hash: string; packages: { name: string; version: string }[] } {
  const packages = omniPackages();
  return {
    hash: hashJson(packages.map((p) => [p.name, p.version, p.hash])),
    packages: packages.map((p) => ({ name: p.name, version: p.version })),
  };
}
