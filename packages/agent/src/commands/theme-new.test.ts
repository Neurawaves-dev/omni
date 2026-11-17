import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { checkContrast, clay, defineTheme, validateTheme } from '@omni/themes';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { json, memoryIo, tempDir, text } from '../../test/helpers.ts';
import { main } from '../index.ts';

const run = promisify(execFile);
const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
// Generated modules import @omni/themes, so the folder that holds them lives inside this package for the run.
const GENERATED = join(PACKAGE, 'test', 'theme-run');
const temp = tempDir('theme-new');

beforeAll(() => {
  rmSync(GENERATED, { recursive: true, force: true });
  for (const sub of ['image', 'refuse', 'check']) mkdirSync(join(GENERATED, sub), { recursive: true });
  writeFileSync(join(GENERATED, 'image', 'ref.png'), new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
  writeFileSync(join(GENERATED, 'refuse', 'ref.png'), 'png');
  writeFileSync(join(GENERATED, 'refuse', 'ref.bmp'), 'bmp');
});
afterAll(() => {
  rmSync(GENERATED, { recursive: true, force: true });
  rmSync(temp, { recursive: true, force: true });
});
afterEach(() => vi.unstubAllEnvs());

/** What a model answers to a brief: a built-in's tokens under another id. */
const briefReply = (patch: Record<string, unknown> = {}): string =>
  JSON.stringify({ ...clay, id: 'dusk', name: 'Dusk', description: 'Warm paper at dusk.', ...patch });

/** What a vision model answers to a reference image. */
const lookReply = JSON.stringify({
  name: 'Harbor Dusk',
  summary: 'Deep navy with a warm amber accent and a serif headline.',
  palette: { bg: '#0f1b2d', ink: '#f2ede4', accent: '#f0a64a' },
  type: {
    display: { category: 'serif', weight: 'bold', tracking: 'tight' },
    body: { category: 'sans', weight: 'regular', tracking: 'normal' },
    size: 'balanced',
  },
  shape: { corner: 'round', stroke: 'regular', dashed: false },
  texture: { grain: 0.1, paper: 0, scanlines: 0 },
  motion: { feel: 'cinematic', camera: 'drift' },
});

function script(cwd: string, name: string, replies: string[]): string {
  writeFileSync(join(cwd, name), JSON.stringify(replies));
  return name;
}

describe('omni theme new --brief', () => {
  const cwd = GENERATED;

  it('writes a theme module from the scripted model that omni theme check passes', async () => {
    const replies = script(cwd, 'brief-replies.json', [briefReply()]);
    const result = await json<{
      theme: { id: string };
      report: { attempts: number; contrastFailures: number };
      written: { dir: string; files: string[]; registry: string };
      estimate: { step: string; model: { priced: boolean } };
      contrast: { pass: boolean };
    }>(['theme', 'new', '--brief', 'warm paper at dusk', '--provider', 'fake', '--script', replies], cwd);
    expect(result.theme.id).toBe('dusk');
    expect(result.report).toMatchObject({ attempts: 1 });
    expect(result.contrast.pass).toBe(true);
    expect(result.estimate).toMatchObject({ step: 'theme new', model: { priced: true } });
    expect(result.written.files).toEqual(['index.ts', 'theme.json', 'README.md', 'index.test.ts']);
    expect(readFileSync(join(cwd, 'themes', 'index.ts'), 'utf8')).toContain("export * as dusk from './dusk/index.ts';");
    const index = readFileSync(join(cwd, 'themes', 'dusk', 'index.ts'), 'utf8');
    expect(index).toContain('registerTheme(duskTheme)');
    expect(index).toContain('warm paper at dusk');
    // The tokens on disk are a theme the schema and the contrast check accept.
    const tokens = JSON.parse(readFileSync(join(cwd, 'themes', 'dusk', 'theme.json'), 'utf8'));
    expect(validateTheme(tokens).ok).toBe(true);
    expect(checkContrast(defineTheme(tokens)).pass).toBe(true);
  });

  it('is checked by omni theme check as a folder, a JSON file and a module', async () => {
    for (const target of ['themes/dusk', 'themes/dusk/theme.json', 'themes/dusk/index.ts']) {
      const result = await json<{ ok: boolean; id: string; failures: unknown[] }>(['theme', 'check', target], cwd);
      expect(result, target).toMatchObject({ ok: true, id: 'dusk', failures: [] });
    }
    const plain = await text(['theme', 'check', 'themes/dusk/index.ts'], cwd);
    expect(plain.out).toMatch(/^ok: dusk passes WCAG AA on all \d+ pairs/);
  });

  it('runs the generated test file, which passes as written', async () => {
    const vitest = fileURLToPath(new URL('../../node_modules/vitest/vitest.mjs', import.meta.url));
    const reportFile = join(temp, 'report.json');
    let failure: string | undefined;
    try {
      await run(
        process.execPath,
        [vitest, 'run', 'test/theme-run', '--maxWorkers=1', '--reporter=json', `--outputFile.json=${reportFile}`],
        { cwd: PACKAGE, maxBuffer: 20_000_000, env: { ...process.env, NODE_NO_WARNINGS: '1' } },
      );
    } catch (error) {
      const failed = error as { stdout?: string; stderr?: string };
      failure = `${failed.stdout ?? ''}\n${failed.stderr ?? ''}`;
    }
    const report = JSON.parse(readFileSync(reportFile, 'utf8')) as {
      numFailedTests: number;
      numPassedTests: number;
      testResults: { name: string; status: string }[];
    };
    expect(failure, JSON.stringify(report.testResults, null, 1)).toBeUndefined();
    expect(report.testResults.map((r) => r.status)).toEqual(['passed']);
    expect(report.numPassedTests).toBe(3);
  });

  it('repairs a palette that fails WCAG AA and says so', async () => {
    const dim = JSON.parse(briefReply({ id: 'dim', name: 'Dim' }));
    dim.colors.ink = '#d8d2c4';
    const replies = script(cwd, 'dim-replies.json', [JSON.stringify(dim)]);
    const result = await json<{ report: { contrastFailures: number; notes: string[] }; contrast: { pass: boolean } }>(
      ['theme', 'new', '--brief', 'a pale look', '--provider', 'fake', '--script', replies],
      cwd,
    );
    expect(result.report.contrastFailures).toBeGreaterThan(0);
    expect(result.report.notes.join(' ')).toContain('Contrast:');
    expect(result.contrast.pass).toBe(true);
    expect((await json<{ ok: boolean }>(['theme', 'check', 'themes/dim'], cwd)).ok).toBe(true);
  });

  it('prints what it wrote, the notes, the usage and the check to run', async () => {
    const replies = script(cwd, 'plain-replies.json', [briefReply({ id: 'plain', name: 'Plain' })]);
    const out = await text(
      ['theme', 'new', '--brief', 'plain', '--provider', 'fake', '--script', replies, '--id', 'plain'],
      cwd,
    );
    expect(out.code, out.err).toBe(0);
    expect(out.out).toContain('Wrote themes/plain/index.ts, themes/plain/theme.json');
    expect(out.out).toContain('plain: Plain (light), passes WCAG AA');
    expect(out.out).toContain('Check: omni theme check themes/plain');
    expect(out.err).toContain('estimate (theme new):');
  });
});

describe('omni theme new --image', () => {
  const cwd = join(GENERATED, 'image');

  it('makes a theme from a described image', async () => {
    const replies = script(cwd, 'look.json', [lookReply]);
    const result = await json<{
      theme: { id: string; mode: string };
      contrast: { pass: boolean };
      estimate: { model: { inputTokens: number } };
    }>(
      [
        'theme',
        'new',
        '--image',
        'ref.png',
        '--note',
        'for a sailing channel',
        '--provider',
        'fake',
        '--script',
        replies,
      ],
      cwd,
    );
    expect(result.theme).toMatchObject({ id: 'harbor-dusk', mode: 'dark' });
    expect(result.contrast.pass).toBe(true);
    // The image counts as input tokens in the estimate.
    expect(result.estimate.model.inputTokens).toBeGreaterThan(1600);
    expect(existsSync(join(cwd, 'themes', 'harbor-dusk', 'theme.json'))).toBe(true);
    expect((await json<{ ok: boolean; id: string }>(['theme', 'check', 'themes/harbor-dusk'], cwd)).id).toBe(
      'harbor-dusk',
    );
  });
});

describe('omni theme new, refusals', () => {
  const cwd = join(GENERATED, 'refuse');
  const fake = ['--provider', 'fake', '--script', 'none.json'];

  it('needs exactly one of --brief and --image, and --note only with an image', async () => {
    for (const argv of [
      ['theme', 'new', ...fake],
      ['theme', 'new', '--brief', 'x', '--image', 'ref.png', ...fake],
      ['theme', 'new', '--brief', 'x', '--note', 'y', ...fake],
      ['theme', 'new', '--brief', '  ', ...fake],
      ['theme', 'new', '--image', 'ref.bmp', ...fake],
    ]) {
      expect((await text(argv, cwd)).code, argv.join(' ')).toBe(2);
    }
    const missing = await json<{ error: { code: string } }>(['theme', 'new', '--image', 'nope.png', ...fake], cwd, 1);
    expect(missing.error.code).toBe('OMNI_AGENT_BAD_SOURCE');
  });

  it('stops on a taken --id before the model is called, and on a model with no credentials', async () => {
    mkdirSync(join(cwd, 'themes', 'taken'), { recursive: true });
    writeFileSync(join(cwd, 'themes', 'taken', 'index.ts'), '// mine\n');
    // The script has no replies: a call to the model would fail with a different error.
    const taken = await json<{ error: { code: string } }>(
      ['theme', 'new', '--brief', 'x', '--id', 'taken', ...fake],
      cwd,
      1,
    );
    expect(taken.error.code).toBe('OMNI_AGENT_EXISTS');
    const bad = await json<{ error: { code: string } }>(
      ['theme', 'new', '--brief', 'x', '--id', 'Bad Id', ...fake],
      cwd,
      1,
    );
    expect(bad.error.code).toBe('OMNI_AGENT_BAD_NAME');
    vi.stubEnv('OMNI_MODEL_PROVIDER', '');
    const none = await json<{ error: { code: string } }>(['theme', 'new', '--brief', 'x'], cwd, 1);
    expect(none.error.code).toBe('OMNI_AGENT_NO_MODEL');
  });

  it('stops above the cost limit before any request, and writes nothing', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('no network in tests')));
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key-not-real');
    const refused = await json<{ error: { code: string; message: string } }>(
      ['theme', 'new', '--brief', 'a look', '--provider', 'anthropic', '--max-usd', '0.00001'],
      cwd,
      1,
    );
    vi.unstubAllGlobals();
    expect(refused.error.code).toBe('OMNI_AGENT_COST');
    expect(refused.error.message).toContain('estimate (theme new)');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(existsSync(join(cwd, 'themes', 'index.ts'))).toBe(false);
  });

  it('gives a model that answers badly twice an error with the problems, and writes nothing', async () => {
    const replies = script(cwd, 'bad.json', ['not json', '{"id":"x"}']);
    const failed = await json<{ error: { code: string } }>(
      ['theme', 'new', '--brief', 'x', '--provider', 'fake', '--script', replies],
      cwd,
      1,
    );
    expect(failed.error.code).toBe('OMNI_THEME_GENERATE_FAILED');
    expect(existsSync(join(cwd, 'themes', 'index.ts'))).toBe(false);
  });
});

describe('omni theme check on a module', () => {
  it('fails a theme that does not pass AA, and reports a missing or empty module', async () => {
    const cwd = join(GENERATED, 'check');
    const pale = { ...clay, id: 'pale', colors: { ...clay.colors, ink: { oklch: [0.85, 0.01, 90], srgb: '#d8d2c4' } } };
    writeFileSync(join(cwd, 'pale.json'), JSON.stringify(pale));
    const failed = await json<{ ok: boolean; failures: unknown[] }>(['theme', 'check', 'pale.json'], cwd, 1);
    expect(failed.ok).toBe(false);
    expect(failed.failures.length).toBeGreaterThan(0);
    writeFileSync(join(cwd, 'empty.ts'), 'export const x = 1;\n');
    const empty = await json<{ error: { code: string; message: string } }>(['theme', 'check', 'empty.ts'], cwd, 1);
    expect(empty.error.message).toContain('registers no theme and exports none');
    const missing = await json<{ error: { code: string } }>(['theme', 'check', 'gone.ts'], cwd, 1);
    expect(missing.error.code).toBe('OMNI_AGENT_UNKNOWN_THEME');
    expect(memoryIo(cwd).err).toBe('');
    expect(await main(['theme', 'check', 'clay'], memoryIo(cwd))).toBe(0);
  });
});
