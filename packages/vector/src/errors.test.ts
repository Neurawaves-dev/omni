import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { VECTOR_ERRORS, vectorError } from './errors.ts';
import { writeCube } from './index.ts';
import { parseCube } from './lut.ts';

const ERRORS_MD = readFileSync(fileURLToPath(new URL('../../../docs/agents/errors.md', import.meta.url)), 'utf8');

describe('vector errors', () => {
  it('documents every code in docs/agents/errors.md, with a hint', () => {
    for (const [code, info] of Object.entries(VECTOR_ERRORS)) {
      expect(ERRORS_MD, code).toContain(`### ${code}\n`);
      expect(info.hint.length, code).toBeGreaterThan(20);
    }
  });

  it('carries the doc anchor and the catalog hint', () => {
    const error = vectorError('OMNI_VECTOR_BAD_PATH', 'x');
    expect(error.docAnchor).toBe('docs/agents/errors.md#omni_vector_bad_path');
    expect(error.hint).toBe(VECTOR_ERRORS.OMNI_VECTOR_BAD_PATH.hint);
  });
});

describe('.cube LUTs', () => {
  it('round-trips a generated LUT and applies the domain', () => {
    const text = writeCube('t', 3, (r, g, b) => [r, g * 0.5, b]);
    const lut = parseCube(text);
    expect(lut.size).toBe(3);
    expect(lut.title).toBe('t');
    expect(lut.data).toHaveLength(81);
    expect(Array.from(lut.data.slice(3 * 4, 3 * 4 + 3))).toEqual([0.5, 0.25, 0]);
    const domain = parseCube(
      'DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\nLUT_3D_SIZE 2\n# c\n' +
        '0 0 0\n2 0 0\n0 2 0\n2 2 0\n0 0 2\n2 0 2\n0 2 2\n2 2 2\n',
    );
    expect(Array.from(domain.data.slice(3, 6))).toEqual([1, 0, 0]);
  });

  it('rejects malformed files with the line', () => {
    for (const bad of [
      '',
      'LUT_3D_SIZE 2\n0 0 0\n',
      'LUT_1D_SIZE 4\n',
      'LUT_3D_SIZE 2\nhello\n',
      'LUT_3D_SIZE 1\n',
      'LUT_3D_SIZE 2\n0 0\n',
    ]) {
      expect(() => parseCube(bad), bad).toThrowError();
    }
    try {
      parseCube('LUT_3D_SIZE 2\nBAD 1\n');
    } catch (error) {
      expect((error as { code: string }).code).toBe('OMNI_VECTOR_BAD_LUT');
      expect((error as Error).message).toMatch(/line 2/);
    }
  });
});
