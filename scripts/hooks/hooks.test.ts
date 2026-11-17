/**
 * The hook scripts fed sample events on STDIN, the way Kiro runs them: a good
 * file passes, a bad one fails with a short reason, and nothing else makes
 * them fail. Also the pure helpers and the launcher script (link-omni.ts).
 * Vendor names and keys are built from parts here so the repo scans stay clean.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { link } from '../link-omni.ts';
import { isSceneFile } from './check-scene.ts';
import { eventFiles } from './event.ts';
import { guardText, isGuarded } from './guard-file.ts';
import { confirmFor, touchedPackages } from './test-touched.ts';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const HOOKS = join(REPO, 'scripts', 'hooks');
const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};

const VENDOR = ['fi', 'sh', ' ', 'au', 'dio'].join('');
const KEY = ['nwk', '_live_', 'A7f3Qz9LmX2vB8kTp5RcW1yHj6NdE4sU'].join('');

type Run = { status: number | null; stdout: string; stderr: string; ms: number };
function run(script: string, event: unknown, args: string[] = []): Run {
  const start = performance.now();
  const input = typeof event === 'string' ? event : JSON.stringify(event);
  const result = spawnSync(process.execPath, [join(HOOKS, script), ...args], {
    input,
    encoding: 'utf8',
    cwd: REPO,
    env: { ...process.env, NODE_NO_WARNINGS: '1', OMNI_FORBIDDEN_NAMES: '' },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, ms: performance.now() - start };
}
const saved = (cwd: string, file: string) => ({
  hook_event_name: 'PostFileSave',
  cwd,
  session_id: 's1',
  file_path: file,
});

describe('event files', () => {
  it('reads the path from the usual fields and resolves it against cwd', () => {
    expect(eventFiles({ cwd: '/p', file_path: 'a.ts' })).toEqual(['/p/a.ts']);
    expect(eventFiles({ cwd: '/p', tool_input: { path: 'src/b.ts' } })).toEqual(['/p/src/b.ts']);
    expect(eventFiles({ cwd: '/p', files: ['/x/c.ts', 'd.ts'] })).toEqual(['/x/c.ts', '/p/d.ts']);
    expect(eventFiles({ hook_event_name: 'Stop' })).toEqual([]);
  });
});

describe('guard-file (PostFileSave)', () => {
  const dir = tempDir('omni-guard-');
  const write = (name: string, text: string) => {
    writeFileSync(join(dir, name), text);
    return name;
  };

  it('passes a clean file quietly and fast', () => {
    const r = run('guard-file.ts', saved(dir, write('clean.ts', 'export const a = 1;\n// Neurawaves voices\n')));
    expect(r).toMatchObject({ status: 0, stdout: '', stderr: '' });
    expect(r.ms).toBeLessThan(2000);
  });
  it('fails a file that names the vendor, with the line and no vendor name in the reason', () => {
    const r = run('guard-file.ts', saved(dir, write('vendor.ts', `const a = 1;\n// voice by ${VENDOR}\n`)));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('vendor.ts:2: names a voice vendor');
    expect(r.stderr.toLowerCase()).not.toContain(VENDOR.split(' ')[0] as string);
    expect(r.ms).toBeLessThan(2000);
  });
  it('fails a file that holds a key pattern, without printing the key', () => {
    const r = run('guard-file.ts', saved(dir, write('key.ts', `const k = "${KEY}";\n`)));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('key.ts:1: looks like a key (neurawaves-key)');
    expect(r.stderr).not.toContain(KEY);
  });
  it('skips files that are meant to hold keys, binaries and lock files', () => {
    for (const name of ['.env', '.dev.vars', 'server.pem', 'pnpm-lock.yaml']) {
      expect(run('guard-file.ts', saved(dir, write(name, `${KEY}\n${VENDOR}\n`))).status, name).toBe(0);
    }
    writeFileSync(join(dir, 'blob.dat'), Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(KEY)]));
    expect(run('guard-file.ts', saved(dir, 'blob.dat')).status).toBe(0);
  });
  it('passes a missing file, an event without a file, and bad input', () => {
    expect(run('guard-file.ts', saved(dir, 'gone.ts')).status).toBe(0);
    expect(run('guard-file.ts', { hook_event_name: 'Stop' }).status).toBe(0);
    expect(run('guard-file.ts', 'not json').status).toBe(0);
    expect(run('guard-file.ts', '').status).toBe(0);
  });
  it('treats fake keys as fine, like the repo scan', () => {
    expect(guardText(`const k = "${['nwk', '_test_', 'fake'.repeat(8)].join('')}";`)).toEqual([]);
  });
  it('is not tripped by its own source or the shared patterns', () => {
    for (const file of ['guard-file.ts', 'check-scene.ts', 'event.ts', 'test-touched.ts', 'hooks.test.ts']) {
      const path = join(HOOKS, file);
      expect(isGuarded(path)).toBe(true);
      expect(guardText(readFileSync(path, 'utf8')), file).toEqual([]);
    }
  });
});

describe('check-scene (PostFileSave)', () => {
  const dir = tempDir('omni-scene-');
  it('passes a good scene file', () => {
    const r = run('check-scene.ts', saved(REPO, 'examples/spine/shapes.ts'));
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('omni check passed');
    expect(r.ms).toBeLessThan(2000);
  });
  it('passes a good JSON scene', () => {
    expect(run('check-scene.ts', saved(REPO, 'examples/json/shapes.json')).stdout).toContain('omni check passed');
  });
  it('fails a scene with a problem, printing the report', () => {
    writeFileSync(join(dir, 'broken.ts'), 'export default composition({ id: 1 });\n');
    const r = run('check-scene.ts', saved(dir, 'broken.ts'));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('omni check found problems');
    expect(r.stderr).toContain('OMNI_');
  });
  it('fails a broken JSON scene', () => {
    writeFileSync(
      join(dir, 'broken.json'),
      JSON.stringify({
        $schema: 'https://omni.neurawaves.dev/schema/scene.schema.json',
        id: 'x',
        children: [{ type: 'nope' }],
      }),
    );
    const r = run('check-scene.ts', { cwd: dir, tool_input: { path: 'broken.json' } });
    expect(r.status).toBe(1);
  });
  it('passes files that are not scenes, without running omni', () => {
    writeFileSync(join(dir, 'helper.ts'), 'export const a = 1;\n');
    writeFileSync(join(dir, 'data.json'), '{"a":1}');
    for (const file of ['helper.ts', 'data.json', 'missing.ts']) {
      expect(run('check-scene.ts', saved(dir, file)), file).toMatchObject({ status: 0, stdout: '', stderr: '' });
    }
    expect(run('check-scene.ts', 'not json').status).toBe(0);
  });
  it('knows a scene from a module', () => {
    expect(isSceneFile(join(REPO, 'examples/spine/shapes.ts'))).toBe(true);
    expect(isSceneFile(join(REPO, 'examples/spine/make-tile.ts'))).toBe(false);
    expect(isSceneFile(join(REPO, 'package.json'))).toBe(false);
  });
});

describe('test-touched (Stop)', () => {
  it('maps changed files to the workspace packages that have a test script', () => {
    const root = tempDir('omni-ws-');
    const pkg = (dir: string, scripts: Record<string, string>) => {
      mkdirSync(join(root, dir), { recursive: true });
      writeFileSync(join(root, dir, 'package.json'), JSON.stringify({ name: dir, scripts }));
    };
    pkg('packages/core', { test: 'vitest run' });
    pkg('packages/packs/code', { test: 'vitest run' });
    pkg('packages/nothing', { build: 'x' });
    pkg('examples', { test: 'vitest run' });
    const changed = [
      'packages/core/src/a.ts',
      'packages/core/test/b.ts',
      'packages/packs/code/src/c.ts',
      'packages/nothing/src/d.ts',
      'examples/spine/e.ts',
      'docs/f.md',
      'package.json',
    ];
    expect(touchedPackages(changed, root)).toEqual(['examples', 'packages/core', 'packages/packs/code']);
    pkg('kiro', { test: 'vitest run' });
    expect(touchedPackages(['scripts/hooks/guard-file.ts', '.kiro/hooks/x.json'], root)).toEqual(['kiro']);
  });
  it('asks nothing when no package is touched, and names the packages otherwise', () => {
    expect(confirmFor([])).toEqual({ skip: true });
    const ask = confirmFor(['packages/core']) as { question: string; options: { run: boolean }[] };
    expect(ask.question).toContain('packages/core');
    expect(ask.options.map((o) => o.run)).toEqual([true, false]);
  });
  it('--confirm prints JSON and exits 0', () => {
    const r = run('test-touched.ts', { hook_event_name: 'Stop' }, ['--confirm']);
    expect(r.status).toBe(0);
    expect(() => JSON.parse(r.stdout)).not.toThrow();
  });
});

describe('link-omni (the PATH step)', () => {
  it('writes an executable launcher that runs the checkout CLI, and reports a folder off the PATH', () => {
    const dir = join(tempDir('omni-link-'), 'bin');
    const result = link({ dir, root: REPO, pathVar: '/usr/bin' });
    expect(result).toMatchObject({ file: join(dir, 'omni'), action: 'written', onPath: false });
    expect(statSync(join(dir, 'omni')).mode & 0o111).not.toBe(0);
    const text = readFileSync(join(dir, 'omni'), 'utf8');
    expect(text).toContain(join(REPO, 'packages', 'agent', 'bin', 'omni.ts'));
    const out = spawnSync(join(dir, 'omni'), ['presets'], { encoding: 'utf8' });
    expect(out.stdout).toContain('16:9-1080p30');
  });
  it('is repeatable, removable, and never replaces a file that is not its own', () => {
    const dir = tempDir('omni-link-');
    expect(link({ dir, pathVar: dir }).onPath).toBe(true);
    expect(link({ dir }).action).toBe('written');
    expect(link({ dir, remove: true }).action).toBe('removed');
    expect(link({ dir, remove: true }).action).toBe('absent');
    writeFileSync(join(dir, 'omni'), '#!/bin/sh\necho mine\n');
    chmodSync(join(dir, 'omni'), 0o755);
    expect(link({ dir }).action).toBe('foreign');
    expect(link({ dir, remove: true }).action).toBe('foreign');
    expect(readFileSync(join(dir, 'omni'), 'utf8')).toContain('mine');
  });
  it('uses OMNI_BIN_DIR or ~/.local/bin of HOME, from the command line', () => {
    const home = tempDir('omni-home-');
    const r = spawnSync(process.execPath, [join(REPO, 'scripts', 'link-omni.ts')], {
      encoding: 'utf8',
      env: { ...process.env, HOME: home, OMNI_BIN_DIR: '', NODE_NO_WARNINGS: '1' },
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(join(home, '.local', 'bin', 'omni'));
  });
});
