import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkSchema, validateSchema } from './json-schema.ts';

const ok = (schema: unknown, value: unknown) => validateSchema(schema as never, value);
const issues = (schema: unknown, value: unknown) => {
  const r = ok(schema, value);
  return r.ok ? [] : r.issues.map((i) => `${i.path} ${i.message}`);
};

describe('validateSchema', () => {
  it('checks types, enums and consts', () => {
    expect(ok({ type: 'integer' }, 3).ok).toBe(true);
    expect(issues({ type: 'integer' }, 3.5)).toEqual(['$ expected integer, got number']);
    expect(ok({ type: ['string', 'null'] }, null).ok).toBe(true);
    expect(issues({ enum: ['a', 'b'] }, 'c')[0]).toContain('must be one of "a", "b"');
    expect(ok({ const: { x: [1, 2] } }, { x: [1, 2] }).ok).toBe(true);
    expect(issues({ const: 1 }, 2)).toEqual(['$ must equal 1']);
  });

  it('checks objects: required, additionalProperties, nested paths', () => {
    const schema = {
      type: 'object',
      properties: { city: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } },
      required: ['city'],
      additionalProperties: false,
    };
    expect(ok(schema, { city: 'Paris', tags: ['a'] }).ok).toBe(true);
    expect(issues(schema, { tags: ['a', 2], extra: 1 })).toEqual([
      '$.city is required',
      '$.tags[1] expected string, got integer',
      '$.extra is not an allowed property',
    ]);
    expect(issues({ type: 'object', additionalProperties: { type: 'number' } }, { a: 1, b: 'x' })).toEqual([
      '$.b expected number, got string',
    ]);
  });

  it('checks arrays, strings and numbers', () => {
    expect(issues({ type: 'array', minItems: 2, uniqueItems: true }, [1, 1])).toEqual([
      '$[1] duplicates an earlier item',
    ]);
    expect(
      issues({ type: 'array', prefixItems: [{ type: 'string' }, { type: 'number' }], items: { type: 'boolean' } }, [
        'a',
        1,
        true,
        'x',
      ]),
    ).toEqual(['$[3] expected boolean, got string']);
    // Too long, and not lower case: two problems, both reported.
    expect(issues({ type: 'string', minLength: 2, maxLength: 3, pattern: '^[a-z]+$' }, 'ABCD')).toHaveLength(2);
    expect(ok({ type: 'string', maxLength: 2 }, '😀😀').ok).toBe(true);
    expect(issues({ type: 'number', minimum: 0, exclusiveMaximum: 10, multipleOf: 0.5 }, 10.25)).toHaveLength(2);
  });

  it('checks anyOf, oneOf, allOf, not and local $ref', () => {
    expect(ok({ anyOf: [{ type: 'string' }, { type: 'number' }] }, 1).ok).toBe(true);
    expect(issues({ anyOf: [{ type: 'string' }, { type: 'number' }] }, true)).toEqual([
      '$ matches none of the anyOf options',
    ]);
    expect(issues({ oneOf: [{ type: 'number' }, { type: 'integer' }] }, 1)).toEqual([
      '$ matches 2 of the oneOf options, not exactly one',
    ]);
    expect(ok({ allOf: [{ type: 'object' }, { required: ['a'] }] }, { a: 1 }).ok).toBe(true);
    expect(issues({ not: { type: 'string' } }, 'x')).toEqual(['$ matches a schema it must not match']);
    const tree = {
      $defs: {
        node: {
          type: 'object',
          properties: { kids: { type: 'array', items: { $ref: '#/$defs/node' } } },
          required: ['kids'],
        },
      },
      $ref: '#/$defs/node',
    };
    expect(ok(tree, { kids: [{ kids: [] }] }).ok).toBe(true);
    expect(issues(tree, { kids: [{}] })).toEqual(['$.kids[0].kids is required']);
  });

  it('accepts annotations and refuses keywords it does not implement', () => {
    expect(ok({ type: 'string', title: 't', description: 'd', format: 'email', default: 'x' }, 'a').ok).toBe(true);
    for (const schema of [
      { patternProperties: {} },
      JSON.parse('{ "if": {}, "then": {} }'),
      { type: 'string', unknownKeyword: 1 },
      { properties: { a: { dependentRequired: {} } } },
    ]) {
      expect(() => checkSchema(schema)).toThrowError(expect.objectContaining({ code: 'OMNI_LLM_BAD_SCHEMA' }));
    }
    expect(() => checkSchema({ pattern: '(' })).toThrowError(expect.objectContaining({ code: 'OMNI_LLM_BAD_SCHEMA' }));
    expect(() => checkSchema({ $ref: '#/nowhere' })).toThrowError(
      expect.objectContaining({ code: 'OMNI_LLM_BAD_SCHEMA' }),
    );
    expect(() => checkSchema({ type: 'text' })).toThrowError(expect.objectContaining({ code: 'OMNI_LLM_BAD_SCHEMA' }));
  });

  it('stops a $ref cycle instead of looping', () => {
    const r = ok({ $defs: { a: { $ref: '#/$defs/a' } }, $ref: '#/$defs/a' }, 1);
    expect(r.ok).toBe(false);
  });
});

describe('validateSchema (property)', () => {
  const json: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
    value: fc.oneof(
      { depthSize: 'small', maxDepth: 3 },
      fc.constant(null),
      fc.boolean(),
      fc.integer(),
      fc.double({ noNaN: true, noDefaultInfinity: true }),
      fc.string(),
      fc.array(tie('value'), { maxLength: 4 }),
      fc.dictionary(fc.string({ maxLength: 6 }), tie('value'), { maxKeys: 4 }),
    ),
  })).value;

  /** A schema that describes exactly this value, built from the value itself. */
  function describe_(value: unknown): unknown {
    if (value === null) return { type: 'null' };
    if (Array.isArray(value))
      return { type: 'array', minItems: value.length, maxItems: value.length, prefixItems: value.map(describe_) };
    if (typeof value === 'object') {
      const o = value as Record<string, unknown>;
      return {
        type: 'object',
        required: Object.keys(o),
        additionalProperties: false,
        properties: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, describe_(v)])),
      };
    }
    return { const: value };
  }

  it('accepts every value against the schema built from it, and rejects another value', () => {
    fc.assert(
      fc.property(json, json, (a, b) => {
        const schema = describe_(a);
        expect(validateSchema(schema as never, a).ok).toBe(true);
        expect(validateSchema(schema as never, b).ok).toBe(JSON.stringify(a) === JSON.stringify(b) || sameShape(a, b));
      }),
      { numRuns: 300 },
    );
  });
});

/** Objects compare without key order, so equal values with another key order still pass. */
function sameShape(a: unknown, b: unknown): boolean {
  const canon = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(canon)
      : v !== null && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([x], [y]) => (x < y ? -1 : 1))
              .map(([k, x]) => [k, canon(x)]),
          )
        : v;
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}
