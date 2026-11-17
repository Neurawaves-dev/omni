import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import { generateThemeSchema, SCHEMA_FILE, schemaText } from '../scripts/schema.ts';
import { sampleInput } from '../test/fixtures.ts';
import { defineTheme } from './index.ts';

describe('theme JSON Schema', () => {
  it('is up to date with the types (run pnpm -F @omni/themes gen:schema)', () => {
    expect(readFileSync(SCHEMA_FILE, 'utf8')).toBe(schemaText(generateThemeSchema()));
  });

  it('accepts a valid theme and the stored form of one', () => {
    const ajv = new Ajv({ strict: false });
    const validate = ajv.compile(
      JSON.parse(readFileSync(fileURLToPath(new URL('../schema/theme.schema.json', import.meta.url)), 'utf8')),
    );
    expect(validate(sampleInput()), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(defineTheme(sampleInput())), JSON.stringify(validate.errors)).toBe(true);
  });

  it('rejects a theme with a missing role and an unknown field', () => {
    const ajv = new Ajv({ strict: false });
    const validate = ajv.compile(JSON.parse(readFileSync(SCHEMA_FILE, 'utf8')));
    const input = sampleInput() as unknown as { colors: Record<string, unknown>; extra?: number };
    delete input.colors.grid;
    expect(validate(input)).toBe(false);
    const other = sampleInput() as unknown as { extra?: number };
    other.extra = 1;
    expect(validate(other)).toBe(false);
  });
});
