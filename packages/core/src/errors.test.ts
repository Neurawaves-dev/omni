import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CORE_ERRORS, closest, errorDocAnchor, OmniError } from './errors.ts';

const SRC = fileURLToPath(new URL('.', import.meta.url));
const ERRORS_MD = readFileSync(fileURLToPath(new URL('../../../docs/agents/errors.md', import.meta.url)), 'utf8');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : [];
  });
}

describe('OmniError', () => {
  it('carries code, message, hint, doc anchor and path', () => {
    const error = new OmniError('OMNI_CORE_UNKNOWN_PROP', 'No prop "wdith".', { path: 'nodes.card.props.wdith' });
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe('OMNI_CORE_UNKNOWN_PROP');
    expect(error.hint).toBe(CORE_ERRORS.OMNI_CORE_UNKNOWN_PROP.hint);
    expect(error.docAnchor).toBe('docs/agents/errors.md#omni_core_unknown_prop');
    expect(error.toJSON()).toEqual({
      code: 'OMNI_CORE_UNKNOWN_PROP',
      message: 'No prop "wdith".',
      hint: CORE_ERRORS.OMNI_CORE_UNKNOWN_PROP.hint,
      docAnchor: 'docs/agents/errors.md#omni_core_unknown_prop',
      path: 'nodes.card.props.wdith',
    });
    expect(String(error)).toContain('Hint:');
  });

  it('accepts a custom hint and keeps the cause', () => {
    const cause = new Error('inner');
    const error = new OmniError('OMNI_CORE_EXPR_THROW', 'boom', { hint: 'custom', cause });
    expect(error.hint).toBe('custom');
    expect(error.cause).toBe(cause);
  });

  it('suggests close names', () => {
    expect(closest('wdith', ['width', 'height'])).toBe('width');
    expect(closest('zzzzzz', ['width', 'height'])).toBeUndefined();
  });
});

describe('error catalog', () => {
  it('documents every code in docs/agents/errors.md with an anchor', () => {
    for (const code of Object.keys(CORE_ERRORS)) {
      expect(ERRORS_MD, `${code} is missing from errors.md`).toContain(`### ${code}\n`);
      expect(errorDocAnchor(code)).toBe(`docs/agents/errors.md#${code.toLowerCase()}`);
    }
  });

  it('lists every code the source raises', () => {
    const used = new Set<string>();
    for (const file of sourceFiles(SRC)) {
      for (const match of readFileSync(file, 'utf8').matchAll(/'(OMNI_[A-Z]+_[A-Z_]+)'/g)) used.add(match[1] as string);
    }
    expect(used.size).toBeGreaterThan(10);
    for (const code of used) expect(Object.keys(CORE_ERRORS), `${code} is not in CORE_ERRORS`).toContain(code);
  });
});
