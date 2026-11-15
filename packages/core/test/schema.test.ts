import { readFileSync } from 'node:fs';
import { Ajv } from 'ajv';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { generateIrSchema, SCHEMA_FILE, schemaText } from '../scripts/schema.ts';
import { parse, serialize } from '../src/index.ts';
import { arbComposition } from './arbitraries.ts';

const committed = readFileSync(SCHEMA_FILE, 'utf8');
const validate = new Ajv({ allErrors: true, strict: false }).compile(JSON.parse(committed));

describe('IR JSON Schema', () => {
  it('is up to date with src/ir/types.ts (run pnpm -F @omni/core gen:schema)', () => {
    expect(schemaText(generateIrSchema())).toBe(committed);
  });

  it('accepts serialized compositions', () => {
    for (const { ir } of fc.sample(arbComposition(), { numRuns: 50, seed: 7 })) {
      const ok = validate(JSON.parse(serialize(ir)));
      expect(validate.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
    }
  });

  it('rejects malformed compositions', () => {
    const { ir } = fc.sample(arbComposition(), { numRuns: 1, seed: 3 })[0] as { ir: Parameters<typeof serialize>[0] };
    const json = JSON.parse(serialize(ir));
    expect(validate({ ...json, irVersion: 2 })).toBe(false);
    expect(validate({ ...json, fps: 30 })).toBe(false);
    expect(validate({ ...json, extra: true })).toBe(false);
    const { root: _root, ...noRoot } = json;
    expect(validate(noRoot)).toBe(false);
    expect(() => parse(JSON.stringify({ ...json, irVersion: 2 }))).toThrowError(
      expect.objectContaining({ code: 'OMNI_CORE_IR_VERSION' }),
    );
  });
});
