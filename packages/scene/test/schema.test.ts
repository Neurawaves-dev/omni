import { readFileSync } from 'node:fs';
import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import { generateSceneSchema, SCHEMA_FILE, schemaText } from '../scripts/schema.ts';
import { SCENE_ERRORS } from '../src/index.ts';

const committed = readFileSync(SCHEMA_FILE, 'utf8');
const example = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../examples/json/${name}`, import.meta.url), 'utf8'));

describe('scene JSON Schema', () => {
  it('is up to date with src/scene/types.ts (run pnpm -F @omni/scene gen:schema)', () => {
    expect(schemaText(generateSceneSchema())).toBe(committed);
  });

  it('accepts the example scenes and rejects malformed ones', () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(JSON.parse(committed));
    for (const name of ['shapes.json', 'layout.json', 'layout-vertical.json']) {
      const ok = validate(example(name));
      expect(validate.errors ?? [], name).toEqual([]);
      expect(ok).toBe(true);
    }
    expect(validate({ id: 's', width: 10, height: 10, fps: 30, duration: 1, extra: true })).toBe(false);
    expect(validate({ id: 's', width: 10, height: 10, fps: 30, duration: 1, theme: { id: 'clay' } })).toBe(true);
    expect(
      validate({ id: 's', width: 10, height: 10, fps: 30, duration: 1, theme: { id: 'clay', accent: 'red' } }),
    ).toBe(false);
    expect(validate({ id: 's', width: 10, height: 10, fps: 30, duration: 1, theme: 'clay' })).toBe(false);
    expect(validate({ id: 's', width: 10, height: 10, fps: 30, duration: 1, children: [{ width: 4 }] })).toBe(false);
  });
});

describe('error catalog', () => {
  it('lists every OMNI_SCENE_* code in docs/agents/errors.md', () => {
    const doc = readFileSync(new URL('../../../docs/agents/errors.md', import.meta.url), 'utf8');
    for (const [code, info] of Object.entries(SCENE_ERRORS)) {
      expect(doc, code).toContain(`### ${code}\n`);
      expect(info.hint.length).toBeGreaterThan(10);
    }
  });
});
