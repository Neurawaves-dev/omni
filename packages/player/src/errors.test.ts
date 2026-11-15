import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLAYER_ERRORS, playerError } from './index.ts';

const SRC = fileURLToPath(new URL('.', import.meta.url));
const ERRORS_MD = readFileSync(fileURLToPath(new URL('../../../docs/agents/errors.md', import.meta.url)), 'utf8');

describe('player error catalog', () => {
  it('documents every player code in docs/agents/errors.md', () => {
    for (const code of Object.keys(PLAYER_ERRORS)) {
      expect(ERRORS_MD, `${code} is missing from errors.md`).toContain(`### ${code}\n`);
    }
  });

  it('lists every code the source raises', () => {
    const used = new Set<string>();
    for (const name of readdirSync(SRC)) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue;
      for (const match of readFileSync(join(SRC, name), 'utf8').matchAll(/'(OMNI_PLAYER_[A-Z_]+)'/g)) {
        used.add(match[1] as string);
      }
    }
    expect([...used].sort()).toEqual(Object.keys(PLAYER_ERRORS).sort());
  });

  it('carries the catalog hint and a doc anchor', () => {
    const error = playerError('OMNI_PLAYER_DISPOSED', 'gone');
    expect(error.hint).toBe(PLAYER_ERRORS.OMNI_PLAYER_DISPOSED.hint);
    expect(error.docAnchor).toBe('docs/agents/errors.md#omni_player_disposed');
  });
});
