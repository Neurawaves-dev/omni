/** The bundle guard and the repo-wide secret scan: they pass on the real code and fail on planted keys and vendor names. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { repoFiles, scanFiles } from '../../../scripts/secret-scan.ts';
import { guardBundle, INITIAL_GZIP_BUDGET } from '../scripts/bundle-guard.ts';

const dir = mkdtempSync(join(tmpdir(), 'omni-guard-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A random key in a common format, made at run time so no key sits in this file. */
function plantedKey(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(40));
  return `sk-proj-${Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')}`;
}

function entry(name: string, body: string): string {
  const path = join(dir, name);
  writeFileSync(path, body);
  return path;
}

describe('bundle guard', () => {
  it('passes on the real browser bundle, page and Worker', async () => {
    const result = await guardBundle();
    expect(result.findings).toEqual([]);
    expect(result.browserBytes).toBeGreaterThan(500);
    expect(result.initialGzip).toBeGreaterThan(0);
    expect(result.initialGzip).toBeLessThanOrEqual(INITIAL_GZIP_BUDGET);
  });

  it('scans the chunks that load on demand, not only the entry', async () => {
    const vendor = `${['Fi', 'sh'].join('')} ${['Au', 'dio'].join('')}`;
    entry('lazy-part.ts', `export const name = ${JSON.stringify(vendor)};\n`);
    const planted = await guardBundle({
      entry: entry(
        'lazy.ts',
        "document.title = 'x';\nvoid import('./lazy-part.ts').then((m) => console.log(m.name));\n",
      ),
    });
    expect(planted.chunks.length).toBeGreaterThanOrEqual(2);
    expect(planted.findings.map((f) => `${f.source}:${f.rule}`)).toEqual(['browser bundle:vendor-name']);
  });

  it('fails on a planted key, and does not print it', async () => {
    const key = plantedKey();
    const { findings } = await guardBundle({
      entry: entry('key.ts', `export const k = ${JSON.stringify(key)};\nconsole.log(k);\n`),
    });
    expect(findings.map((f) => `${f.source}:${f.rule}`)).toContain('browser bundle:sk-key');
    expect(JSON.stringify(findings)).not.toContain(key.slice(8));
  });

  it('fails on a planted vendor name, and on one added through OMNI_FORBIDDEN_NAMES', async () => {
    const vendor = `${['Fi', 'sh'].join('')} ${['Au', 'dio'].join('')}`;
    const planted = await guardBundle({
      entry: entry('vendor.ts', `document.title = ${JSON.stringify(`Voices by ${vendor}`)};\n`),
    });
    expect(planted.findings.map((f) => `${f.source}:${f.rule}`)).toEqual(['browser bundle:vendor-name']);
    const custom = await guardBundle({
      entry: entry('custom.ts', 'document.title = "Powered by Acmevoice";\n'),
      env: { OMNI_FORBIDDEN_NAMES: 'acmevoice' },
    });
    expect(custom.findings.map((f) => `${f.source}:${f.rule}`)).toEqual(['browser bundle:vendor-name']);
  });

  it('fails when browser code names a Worker secret', async () => {
    const { findings } = await guardBundle({ entry: entry('name.ts', 'console.log("NEURAWAVES_API_KEY");\n') });
    expect(findings.map((f) => f.rule)).toEqual(['secret-name']);
  });
});

describe('secret scan', () => {
  it('finds nothing in the repository', () => {
    const files = repoFiles();
    expect(files.length).toBeGreaterThan(100);
    expect(scanFiles(files)).toEqual([]);
  });

  it('finds planted keys of several kinds, and skips values that say they are fake', () => {
    const key = plantedKey();
    const aws = `AKIA${'QWERTYUIOPASDFGH'}`;
    // A Neurawaves developer key: its prefix words must not make it look hand-written.
    const nwk = `nwk_live_${key.slice(8, 51).padEnd(43, 'Q')}`;
    const path = entry(
      'planted.ts',
      [
        `const openai = '${key}';`,
        `const aws = '${aws}';`,
        `const token = 'fake-token-for-tests-only-000000';`,
        `const k = 'sk-test-key-not-real';`,
        `const voice = '${nwk}';`,
        `const mock = 'nwk_live_LocalMockKeyNotARealSecret_xxxxxxxxxxxxxxxx';`,
      ].join('\n'),
    );
    const findings = scanFiles([path]);
    expect(findings.map((f) => [f.line, f.rule])).toEqual([
      [1, 'sk-key'],
      [2, 'aws-access-key'],
      [5, 'neurawaves-key'],
    ]);
  });
});
