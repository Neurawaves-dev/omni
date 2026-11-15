/** Package-wide rules: no Node built-ins or timers in src, every error code documented, entry points load in plain Node. */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LLM_ERRORS, llmError } from './index.ts';

const SRC = fileURLToPath(new URL('.', import.meta.url));
const SPEECH = fileURLToPath(new URL('../speech/', import.meta.url));
const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const ERRORS_MD = readFileSync(join(ROOT, 'docs/agents/errors.md'), 'utf8');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : [];
  });
}

describe('@omni/llm', () => {
  it('keeps src free of Node built-ins and of the wall clock outside the handler, and never reads the environment', () => {
    const builtins = new Set(builtinModules);
    const files = sourceFiles(SRC);
    expect(files.length).toBeGreaterThan(20);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/from '([^']+)'/g)) {
        const spec = m[1] as string;
        expect(spec.startsWith('node:') || builtins.has(spec), `${file} imports ${spec}`).toBe(false);
      }
      expect(/process\.env|\bBuffer\b|require\(/.test(text), `${file} uses a Node global`).toBe(false);
      expect(/Math\.random|performance\.now/.test(text), file).toBe(false);
      if (!file.endsWith('handler.ts')) expect(/Date\.now/.test(text), file).toBe(false);
    }
  });

  it('documents every error code, and lists every code the source raises', () => {
    for (const code of Object.keys(LLM_ERRORS)) {
      expect(ERRORS_MD, `${code} is missing from errors.md`).toContain(`### ${code}\n`);
    }
    const used = new Set<string>();
    for (const file of [...sourceFiles(SRC), ...sourceFiles(SPEECH)]) {
      for (const m of readFileSync(file, 'utf8').matchAll(/'(OMNI_LLM_[A-Z_]+)'/g)) used.add(m[1] as string);
    }
    expect(used.size).toBe(Object.keys(LLM_ERRORS).length);
    for (const code of used) expect(Object.keys(LLM_ERRORS), `${code} is not in LLM_ERRORS`).toContain(code);
    const error = llmError('OMNI_LLM_UNSUPPORTED', 'x');
    expect(error.hint).toBe(LLM_ERRORS.OMNI_LLM_UNSUPPORTED.hint);
    expect(error.docAnchor).toBe('docs/agents/errors.md#omni_llm_unsupported');
  });

  it('never names a voice vendor in its source, tests or docs', () => {
    const banned = [
      `${['fi', 'sh'].join('')}[ ._-]?${['au', 'dio'].join('')}`,
      ['live', 'kit'].join(''),
      ['eleven', 'labs'].join(''),
      ['vap', 'i\\.ai'].join(''),
    ];
    const files = [
      ...sourceFiles(SRC),
      ...sourceFiles(SPEECH),
      ...sourceFiles(join(PACKAGE, 'test')),
      join(PACKAGE, 'README.md'),
      join(ROOT, 'docs/agents/llm.md'),
      join(ROOT, 'docs/progress/entries/T20.md'),
    ];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const word of banned)
        expect(new RegExp(word, 'i').test(text), `${file} names a vendor (${word})`).toBe(false);
    }
  });

  it('loads its entry point in plain Node through the package exports', () => {
    const script = `
      const llm = await import('@omni/llm');
      const fake = llm.fakeLlm({ script: ['hello'] });
      const r = await fake.complete({ model: 'm', input: 'hi' });
      console.log(JSON.stringify({ text: r.text, provider: r.provider, handler: typeof llm.createChatCompletionsHandler }));
    `;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: PACKAGE,
      encoding: 'utf8',
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
    });
    expect(JSON.parse(out.trim())).toEqual({ text: 'hello', provider: 'fake', handler: 'function' });
  });
});
