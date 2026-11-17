import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Io, main } from '../index.ts';
import { KINDS, REGISTRY_DIRS } from '../scaffold/names.ts';
import { namesFor } from './new.ts';

const run = promisify(execFile);
const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
// Generated modules need @omni/* from this package's node_modules, so they live inside it for the run.
const GENERATED = join(PACKAGE, 'test', 'scaffold-run');
const OUT = fileURLToPath(new URL('../../../../out/test-agent-new/', import.meta.url));

function memoryIo(cwd: string): Io & { out: string; err: string } {
  const io = {
    out: '',
    err: '',
    cwd,
    isTTY: false,
    stdout: (text: string) => {
      io.out += text;
    },
    stderr: (text: string) => {
      io.err += text;
    },
  };
  return io;
}

beforeAll(() => {
  rmSync(GENERATED, { recursive: true, force: true });
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(GENERATED, { recursive: true });
  mkdirSync(OUT, { recursive: true });
});
afterAll(() => {
  rmSync(GENERATED, { recursive: true, force: true });
  rmSync(OUT, { recursive: true, force: true });
});

describe('names', () => {
  it('turns a hyphenated name into its spellings', () => {
    expect(namesFor('my-card')).toEqual({ name: 'my-card', camel: 'myCard', pascal: 'MyCard', title: 'My Card' });
    expect(namesFor('sunrise')).toEqual({ name: 'sunrise', camel: 'sunrise', pascal: 'Sunrise', title: 'Sunrise' });
  });
});

describe('omni new', () => {
  it('writes index.ts, README.md and a test into the registry folder, and exports it from the barrel', async () => {
    const io = memoryIo(OUT);
    expect(await main(['new', 'node', 'my-card'], io)).toBe(0);
    expect(io.out).toContain('Wrote nodes/my-card/index.ts, nodes/my-card/README.md, nodes/my-card/index.test.ts');
    expect(io.out).toContain('Registered in nodes/index.ts');
    expect(readdirSync(join(OUT, 'nodes', 'my-card')).sort()).toEqual(['README.md', 'index.test.ts', 'index.ts']);
    expect(readFileSync(join(OUT, 'nodes', 'index.ts'), 'utf8')).toContain(
      "export * as myCard from './my-card/index.ts';",
    );
    expect(await main(['new', 'node', 'other-card'], memoryIo(OUT))).toBe(0);
    const barrel = readFileSync(join(OUT, 'nodes', 'index.ts'), 'utf8');
    expect(barrel).toContain("export * as myCard from './my-card/index.ts';");
    expect(barrel).toContain("export * as otherCard from './other-card/index.ts';");
  });

  it('reports the files as JSON, and accepts the long spellings of a kind', async () => {
    const io = memoryIo(OUT);
    expect(await main(['new', 'sound-preset', 'blip', '--json'], io)).toBe(0);
    const result = JSON.parse(io.out) as { kind: string; files: string[]; test: string };
    expect(result).toMatchObject({ kind: 'sound', files: ['index.ts', 'README.md', 'index.test.ts'] });
    expect(result.test).toBe('npx vitest run sounds/blip/index.test.ts');
    expect(existsSync(join(OUT, 'sounds', 'blip', 'index.ts'))).toBe(true);
    expect(await main(['new', 'node-type', 'long-form', '--dir', 'custom/nodes'], memoryIo(OUT))).toBe(0);
    expect(existsSync(join(OUT, 'custom', 'nodes', 'long-form', 'index.ts'))).toBe(true);
  });

  it('writes a package.json for a pack', async () => {
    expect(await main(['new', 'pack', 'finance', '--dir', 'packs-here'], memoryIo(OUT))).toBe(0);
    const manifest = JSON.parse(readFileSync(join(OUT, 'packs-here', 'finance', 'package.json'), 'utf8'));
    expect(manifest).toMatchObject({ name: '@omni/pack-finance', type: 'module', private: true });
  });

  it('refuses bad names, unknown kinds and existing modules, and overwrites with --force', async () => {
    const kind = memoryIo(OUT);
    expect(await main(['new', 'widget', 'thing'], kind)).toBe(1);
    expect(kind.err).toContain('OMNI_AGENT_UNKNOWN_KIND');
    for (const bad of ['My Card', 'Card', '9lives', 'a--b', 'class']) {
      const io = memoryIo(OUT);
      expect(await main(['new', 'node', bad], io), bad).toBe(1);
      expect(io.err, bad).toContain('OMNI_AGENT_BAD_NAME');
    }
    const taken = memoryIo(OUT);
    expect(await main(['new', 'node', 'rect'], taken)).toBe(1);
    expect(taken.err).toContain('is already a node type');
    const again = memoryIo(OUT);
    expect(await main(['new', 'node', 'my-card'], again)).toBe(1);
    expect(again.err).toContain('OMNI_AGENT_EXISTS');
    writeFileSync(join(OUT, 'nodes', 'my-card', 'index.ts'), '// mine\n');
    expect(await main(['new', 'node', 'my-card', '--force'], memoryIo(OUT))).toBe(0);
    expect(readFileSync(join(OUT, 'nodes', 'my-card', 'index.ts'), 'utf8')).toContain('registerNodeType({');
    const barrel = readFileSync(join(OUT, 'nodes', 'index.ts'), 'utf8');
    expect(barrel.match(/my-card/g)).toHaveLength(1);
  });

  it('writes output for every kind that passes its own test', async () => {
    const registries = new Set<string>();
    for (const kind of KINDS) {
      const io = memoryIo(GENERATED);
      expect(await main(['new', kind, `sample-${kind}`], io), `${kind}: ${io.err}`).toBe(0);
      registries.add(REGISTRY_DIRS[kind]);
      expect(existsSync(join(GENERATED, REGISTRY_DIRS[kind], `sample-${kind}`, 'index.test.ts'))).toBe(true);
    }
    expect(registries.size).toBe(KINDS.length);
    const vitest = fileURLToPath(new URL('../../node_modules/vitest/vitest.mjs', import.meta.url));
    const reportFile = join(OUT, 'scaffold-report.json');
    type Report = { numFailedTests: number; numPassedTests: number; testResults: { name: string; status: string }[] };
    let failure: string | undefined;
    try {
      await run(
        process.execPath,
        [vitest, 'run', 'test/scaffold-run', '--maxWorkers=1', '--reporter=json', `--outputFile.json=${reportFile}`],
        { cwd: PACKAGE, maxBuffer: 20_000_000, env: { ...process.env, NODE_NO_WARNINGS: '1' } },
      );
    } catch (error) {
      const failed = error as { stdout?: string; stderr?: string };
      failure = `${failed.stdout ?? ''}\n${failed.stderr ?? ''}`;
    }
    const report = JSON.parse(readFileSync(reportFile, 'utf8')) as Report;
    expect(failure, JSON.stringify(report.testResults, null, 1)).toBeUndefined();
    expect(report.testResults.map((r) => r.status)).toEqual(KINDS.map(() => 'passed'));
    expect(report.testResults).toHaveLength(KINDS.length);
    expect(report.numFailedTests).toBe(0);
    expect(report.numPassedTests).toBeGreaterThanOrEqual(KINDS.length * 2);
  });
});
