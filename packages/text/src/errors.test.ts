import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TEXT_ERRORS, textError } from './index.ts';

const SRC = fileURLToPath(new URL('.', import.meta.url));
const ERRORS_MD = readFileSync(fileURLToPath(new URL('../../../docs/agents/errors.md', import.meta.url)), 'utf8');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : [];
  });
}

describe('text error catalog', () => {
  it('documents every text code in docs/agents/errors.md', () => {
    for (const code of Object.keys(TEXT_ERRORS)) {
      expect(ERRORS_MD, `${code} is missing from errors.md`).toContain(`### ${code}\n`);
    }
  });

  it('lists every code the source raises', () => {
    const used = new Set<string>();
    for (const file of sourceFiles(SRC)) {
      for (const match of readFileSync(file, 'utf8').matchAll(/'(OMNI_TEXT_[A-Z_]+)'/g)) used.add(match[1] as string);
    }
    expect(used.size).toBeGreaterThanOrEqual(6);
    for (const code of used) expect(Object.keys(TEXT_ERRORS), `${code} is not in TEXT_ERRORS`).toContain(code);
  });

  it('carries the catalog hint and a doc anchor', () => {
    const error = textError('OMNI_TEXT_BAD_PATH', 'Path "x" does not parse.', { path: 'nodes.t.props.path' });
    expect(error.hint).toBe(TEXT_ERRORS.OMNI_TEXT_BAD_PATH.hint);
    expect(error.docAnchor).toBe('docs/agents/errors.md#omni_text_bad_path');
    expect(error.toJSON()).toMatchObject({ code: 'OMNI_TEXT_BAD_PATH', path: 'nodes.t.props.path' });
  });
});
