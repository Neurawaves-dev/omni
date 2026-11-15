/** Package rules: a browser-safe src, documented error codes, no vendor names, an entry that loads. */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LIVE_ERRORS, liveError } from './index.ts';

const SRC = fileURLToPath(new URL('.', import.meta.url));
const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const ERRORS_MD = readFileSync(join(ROOT, 'docs/agents/errors.md'), 'utf8');

function files(dir: string, tests: boolean): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return files(full, tests);
    if (!entry.name.endsWith('.ts')) return [];
    return entry.name.endsWith('.test.ts') === tests || tests ? [full] : [];
  });
}

describe('@omni/live', () => {
  it('imports no Node built-ins, never reads the wall clock and uses no unseeded randomness', () => {
    const builtins = new Set(builtinModules);
    const src = files(SRC, false);
    expect(src.length).toBeGreaterThan(15);
    for (const file of src) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/from '([^']+)'/g)) {
        const spec = m[1] as string;
        expect(spec.startsWith('node:') || builtins.has(spec), `${file} imports ${spec}`).toBe(false);
      }
      expect(/process\.env|\bBuffer\b|require\(/.test(text), `${file} uses a Node global`).toBe(false);
      expect(/Date\.now|new Date\(|performance\.now|Math\.random/.test(text), `${file} reads the wall clock`).toBe(
        false,
      );
      // Timers come from the injected Timers, except the defaults and the fake clock's own flushing.
      if (!file.endsWith('time.ts'))
        expect(/\bsetTimeout\(|setInterval\(/.test(text.replace(/timers\.setTimeout\(/g, '')), file).toBe(false);
    }
  });

  it('documents every error code, and lists every code the source raises', () => {
    for (const code of Object.keys(LIVE_ERRORS)) {
      expect(ERRORS_MD, `${code} is missing from errors.md`).toContain(`### ${code}\n`);
    }
    const used = new Set<string>();
    for (const file of files(SRC, false)) {
      for (const m of readFileSync(file, 'utf8').matchAll(/'(OMNI_LIVE_[A-Z_]+)'/g)) used.add(m[1] as string);
    }
    expect([...used].sort()).toEqual(Object.keys(LIVE_ERRORS).sort());
    const error = liveError('OMNI_LIVE_CUE', 'x');
    expect(error.hint).toBe(LIVE_ERRORS.OMNI_LIVE_CUE.hint);
    expect(error.docAnchor).toBe('docs/agents/errors.md#omni_live_cue');
  });

  it('names no voice or voice-agent vendor', () => {
    const banned = [
      `${['fi', 'sh'].join('')}[ ._-]?${['au', 'dio'].join('')}`,
      ['eleven', 'labs'].join(''),
      ['vap', 'i\\.ai'].join(''),
      ['re', 'tell'].join(''),
      ['deep', 'gram'].join(''),
      ['carte', 'sia'].join(''),
    ];
    const targets = [
      ...files(SRC, true),
      join(PACKAGE, 'README.md'),
      join(ROOT, 'docs/agents/live.md'),
      join(ROOT, 'docs/progress/entries/T21.md'),
      ...(existsSync(join(ROOT, 'examples/live')) ? files(join(ROOT, 'examples/live'), true) : []),
    ];
    for (const file of targets) {
      let text: string;
      try {
        text = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      for (const word of banned)
        expect(new RegExp(word, 'i').test(text), `${file} names a vendor (${word})`).toBe(false);
    }
  });

  it('loads its entry point in plain Node through the package exports', () => {
    const script = `
      const live = await import('@omni/live');
      const units = live.parseUnits('Hi {show a}there. Bye.');
      console.log(JSON.stringify({ units: units.length, engine: typeof live.omniEngine, view: typeof live.createLiveView }));
    `;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: PACKAGE,
      encoding: 'utf8',
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
    });
    expect(JSON.parse(out.trim())).toEqual({ units: 2, engine: 'function', view: 'function' });
  });
});
