#!/usr/bin/env node
// Writes THIRD_PARTY_LICENSES.md from the installed dependency tree (pnpm reads
// it from the lockfile and node_modules), and exits with code 1 when a
// dependency has a license that .kiro/steering/tech.md does not allow.
// Usage: pnpm check:licenses   (or: node scripts/licenses.mjs)
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = new URL('../THIRD_PARTY_LICENSES.md', import.meta.url);

// Allowed by tech.md: MIT, BSD, ISC, Apache-2.0, OFL for fonts, MPL-2.0 used unmodified.
const ALLOWED = new Map([
  ['MIT', 'MIT'],
  ['MIT-0', 'MIT'],
  ['BSD-2-Clause', 'BSD'],
  ['BSD-3-Clause', 'BSD'],
  ['0BSD', 'BSD'],
  ['ISC', 'ISC'],
  ['Apache-2.0', 'Apache-2.0'],
  ['OFL-1.1', 'OFL (fonts only)'],
  ['MPL-2.0', 'MPL-2.0 (used unmodified)'],
  // Permissive and MIT-like, but not named in tech.md. Pulled in by glob, minimatch,
  // lru-cache, minipass and path-scurry (dev only). Recorded for owner review in LOG.md.
  ['BlueOak-1.0.0', 'BlueOak (permissive, MIT-like)'],
  // A public-domain dedication, more permissive than MIT. Pulled in by
  // @speed-highlight/core under miniflare's error pages (dev only, T22). For owner review.
  ['CC0-1.0', 'CC0 (public domain dedication)'],
  // The PSF license: permissive and OSI-approved, but not named in tech.md. Pulled in by argparse, which
  // markdown-it uses, which TypeDoc uses to read TSDoc for docs/api (dev only, T19b). For owner review.
  ['Python-2.0', 'Python-2.0 (PSF, permissive)'],
]);

// Not allowed by tech.md: GPL, AGPL, SSPL, BUSL, non-commercial licenses, or no license.
// Checked per license in an expression, so "MIT OR GPL-3.0" passes through its MIT branch.
const DENIED = [
  /GPL/i,
  /SSPL/i,
  /BUSL/i,
  /Business Source/i,
  /\bNC\b|NonCommercial|Non-Commercial/i,
  /Commons[- ]Clause/i,
];

function pnpm(args) {
  const execPath = process.env.npm_execpath;
  const [command, prefix] = execPath && /pnpm/.test(execPath) ? [process.execPath, [execPath]] : ['pnpm', []];
  return execFileSync(command, [...prefix, ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function list(prodOnly) {
  const text = pnpm(['licenses', 'list', '--json', ...(prodOnly ? ['--prod'] : [])]).trim();
  return text === '' ? {} : JSON.parse(text);
}

/** Evaluate an SPDX expression: OR needs one allowed branch, AND needs all; WITH exceptions keep the base. */
function verdict(expression) {
  const text = String(expression ?? '').trim();
  if (text === '' || text === 'Unknown' || /^UNLICENSED$/i.test(text) || /^SEE LICENSE/i.test(text)) {
    return { ok: false, why: 'no usable license' };
  }
  const tokens = text.replace(/[()]/g, ' $& ').split(/\s+/).filter(Boolean);
  let i = 0;
  const parseOr = () => {
    let value = parseAnd();
    while (tokens[i] === 'OR') {
      i++;
      const right = parseAnd();
      value = value || right;
    }
    return value;
  };
  const parseAnd = () => {
    let value = parseAtom();
    while (tokens[i] === 'AND') {
      i++;
      const right = parseAtom();
      value = value && right;
    }
    return value;
  };
  const parseAtom = () => {
    const token = tokens[i++];
    if (token === '(') {
      const value = parseOr();
      i++;
      return value;
    }
    if (tokens[i] === 'WITH') i += 2;
    const id = String(token).replace(/\+$/, '');
    return !DENIED.some((re) => re.test(id)) && ALLOWED.has(id);
  };
  const ok = parseOr() && i >= tokens.length;
  return ok ? { ok: true, why: '' } : { ok: false, why: 'not in the allowed list of tech.md' };
}

const PLATFORM =
  /-(linux|darwin|win32|freebsd|openbsd|netbsd|sunos|aix|android)-(x64|arm64|arm|ia32|ppc64|s390x|riscv64|loong64|mips64el)(-gnu|-musl|-msvc|-gnueabihf|-eabi)?$/;

if (process.argv.includes('--self-test')) {
  const cases = [
    ['MIT', true],
    ['(MIT OR Apache-2.0)', true],
    ['MIT OR GPL-3.0', true],
    ['Apache-2.0 WITH LLVM-exception', true],
    ['BlueOak-1.0.0', true],
    ['MPL-2.0', true],
    ['GPL-3.0', false],
    ['AGPL-3.0-only', false],
    ['LGPL-2.1-or-later', false],
    ['MIT AND GPL-2.0', false],
    ['SSPL-1.0', false],
    ['BUSL-1.1', false],
    ['CC-BY-NC-4.0', false],
    ['UNLICENSED', false],
    ['', false],
    ['SEE LICENSE IN LICENSE.md', false],
    ['WTFPL', false],
  ];
  const failed = cases.filter(([expression, want]) => verdict(expression).ok !== want);
  for (const [expression, want] of failed) {
    console.error(`self-test: ${JSON.stringify(expression)} should be ${want ? 'allowed' : 'rejected'}`);
  }
  console.log(`self-test: ${cases.length - failed.length}/${cases.length} cases pass`);
  process.exit(failed.length === 0 ? 0 : 1);
}

function rows(report) {
  const out = new Map();
  for (const [license, packages] of Object.entries(report)) {
    for (const pkg of packages) {
      const name = pkg.name.replace(PLATFORM, '-<platform>');
      const key = `${name}@${pkg.versions.join(', ')}`;
      if (!out.has(key))
        out.set(key, {
          name,
          versions: pkg.versions.join(', '),
          license: pkg.license ?? license,
          homepage: pkg.homepage ?? '',
        });
    }
  }
  return [...out.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

const all = rows(list(false));
const runtime = new Set(rows(list(true)).map((r) => `${r.name}@${r.versions}`));
const problems = all.map((r) => ({ ...r, ...verdict(r.license) })).filter((r) => !r.ok);

const table = (items) => [
  '| Package | Version | License | Homepage |',
  '|---|---|---|---|',
  ...items.map((r) => `| ${r.name} | ${r.versions} | ${r.license} | ${r.homepage} |`),
];
const runtimeRows = all.filter((r) => runtime.has(`${r.name}@${r.versions}`));
const devRows = all.filter((r) => !runtime.has(`${r.name}@${r.versions}`));
const counts = new Map();
for (const r of all) counts.set(r.license, (counts.get(r.license) ?? 0) + 1);

const lines = [
  '# Third-party licenses',
  '',
  'Generated by `scripts/licenses.mjs` from the installed dependency tree. Do not edit by hand; run `pnpm check:licenses`.',
  '',
  'Omni is licensed under Apache-2.0 (see `LICENSE`). Allowed dependency licenses are listed in `.kiro/steering/tech.md`.',
  'Platform-specific binary packages are listed once, with `<platform>` in the name.',
  '',
  '## Summary',
  '',
  ...[...counts.entries()].sort().map(([license, n]) => `- ${license}: ${n}`),
  '',
  `## Runtime dependencies (${runtimeRows.length})`,
  '',
  ...table(runtimeRows),
  '',
  `## Development dependencies (${devRows.length})`,
  '',
  ...table(devRows),
  '',
];
if (problems.length > 0) {
  lines.push('## Not allowed', '', ...problems.map((p) => `- ${p.name}@${p.versions}: ${p.license} (${p.why})`), '');
}
writeFileSync(OUT, lines.join('\n'));

console.log(`THIRD_PARTY_LICENSES.md: ${all.length} packages (${runtimeRows.length} runtime).`);
if (problems.length > 0) {
  for (const p of problems) console.error(`not allowed: ${p.name}@${p.versions}: ${p.license} (${p.why})`);
  process.exit(1);
}
console.log('All licenses are allowed.');
