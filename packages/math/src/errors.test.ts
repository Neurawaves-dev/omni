import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MATH_ERRORS, mathError } from './errors.ts';

const ERRORS_MD = readFileSync(fileURLToPath(new URL('../../../docs/agents/errors.md', import.meta.url)), 'utf8');

describe('math errors', () => {
  it('documents every code in docs/agents/errors.md, with a hint', () => {
    for (const [code, info] of Object.entries(MATH_ERRORS)) {
      expect(ERRORS_MD, code).toContain(`### ${code}\n`);
      expect(info.hint.length, code).toBeGreaterThan(20);
    }
  });

  it('carries the doc anchor and the catalog hint', () => {
    const error = mathError('OMNI_MATH_TEX', 'x');
    expect(error.docAnchor).toBe('docs/agents/errors.md#omni_math_tex');
    expect(error.hint).toBe(MATH_ERRORS.OMNI_MATH_TEX.hint);
  });
});
