/** Package-wide rules: src never imports Node, every error code is documented, the entry points load in plain Node. */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workerModules } from '@omni/render';
import { describe, expect, it } from 'vitest';
import { SPEECH_ERRORS, speechError } from './index.ts';

const SRC = fileURLToPath(new URL('.', import.meta.url));
const NODE = fileURLToPath(new URL('../node/', import.meta.url));
const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const ERRORS_MD = readFileSync(fileURLToPath(new URL('../../../docs/agents/errors.md', import.meta.url)), 'utf8');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : [];
  });
}

describe('@omni/speech', () => {
  it('keeps src free of Node built-ins, the wall clock, unseeded randomness and timers', () => {
    const builtins = new Set(builtinModules);
    const files = sourceFiles(SRC);
    expect(files.length).toBeGreaterThan(20);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/from '([^']+)'/g)) {
        const spec = m[1] as string;
        expect(spec.startsWith('node:') || builtins.has(spec), `${file} imports ${spec}`).toBe(false);
      }
      expect(/\b(Date\.now|performance\.now|Math\.random|setTimeout|setInterval|fetch\()\b/.test(text), file).toBe(
        false,
      );
    }
  });

  it('documents every speech error code, and lists every code the source raises', () => {
    for (const code of Object.keys(SPEECH_ERRORS)) {
      expect(ERRORS_MD, `${code} is missing from errors.md`).toContain(`### ${code}\n`);
    }
    const used = new Set<string>();
    for (const file of [...sourceFiles(SRC), ...sourceFiles(NODE)]) {
      for (const m of readFileSync(file, 'utf8').matchAll(/'(OMNI_SPEECH_[A-Z_]+)'/g)) used.add(m[1] as string);
    }
    expect(used.size).toBeGreaterThanOrEqual(18);
    for (const code of used) expect(Object.keys(SPEECH_ERRORS), `${code} is not in SPEECH_ERRORS`).toContain(code);
    const error = speechError('OMNI_SPEECH_BAD_CUE', 'x', { path: 'script:1:1' });
    expect(error.hint).toBe(SPEECH_ERRORS.OMNI_SPEECH_BAD_CUE.hint);
    expect(error.docAnchor).toBe('docs/agents/errors.md#omni_speech_bad_cue');
  });

  it('never names the company behind Neurawaves voices', () => {
    const files = [...sourceFiles(SRC), ...sourceFiles(NODE), join(PACKAGE, 'README.md')];
    const banned = `${['fi', 'sh'].join('')}[ ._-]?${['au', 'dio'].join('')}`;
    for (const file of files) {
      expect(new RegExp(banned, 'i').test(readFileSync(file, 'utf8')), file).toBe(false);
    }
  });

  it('keeps the core entry free of @omni/text and of side effects', () => {
    // Walk core.ts and every module it reaches through relative imports.
    const seen = new Set<string>();
    const external = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/(?:from|import) '([^']+)'/g)) {
        const spec = m[1] as string;
        if (spec.startsWith('.')) visit(join(file, '..', spec));
        else external.add(spec);
      }
    };
    visit(join(SRC, 'core.ts'));
    expect([...external].filter((s) => s.startsWith('@omni/')).sort()).toEqual(['@omni/audio', '@omni/core']);
    expect([...seen].some((f) => f.includes('/captions/'))).toBe(false);
    expect(/registerNodeType\(/.test(readFileSync(join(SRC, 'core.ts'), 'utf8'))).toBe(false);
  });

  it('adds its entry and @omni/text to the render worker modules', () => {
    const urls = workerModules();
    expect(urls).toContain(new URL('./index.ts', import.meta.url).href);
    expect(urls.some((u) => u.endsWith('/packages/text/src/index.ts'))).toBe(true);
  });

  it('loads its entry points in plain Node through the package exports', () => {
    const script = `
      const speech = await import('@omni/speech');
      const node = await import('@omni/speech/node');
      const ast = speech.parseScript('Hello {show x}world.');
      const n = await speech.narrate(ast, { provider: speech.fakeProvider({ audio: 'silent' }) });
      console.log(JSON.stringify({ cues: n.cues.length, words: n.words.length, node: typeof node.neurawaves }));
    `;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: PACKAGE,
      encoding: 'utf8',
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
    });
    expect(JSON.parse(out.trim())).toEqual({ cues: 1, words: 2, node: 'function' });
  });
});
