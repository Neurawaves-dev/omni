import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbComposition } from '../../test/arbitraries.ts';
import { checkProperty } from '../../test/property.ts';
import { canonicalJson } from '../json.ts';
import { hashIR, parse, serialize, subtreeHash } from './serialize.ts';

describe('P11: the IR round-trips', () => {
  it('serialize, parse, serialize gives identical bytes', () => {
    checkProperty(
      fc.property(arbComposition(), ({ ir }) => {
        const text = serialize(ir);
        const parsed = parse(text);
        expect(serialize(parsed)).toBe(text);
        expect(hashIR(parsed)).toBe(hashIR(ir));
        expect(subtreeHash(parsed, parsed.root)).toBe(subtreeHash(ir, ir.root));
      }),
    );
  });

  it('canonical JSON ignores key order and round-trips any JSON value', () => {
    const shuffle = (value: unknown, flip: boolean): unknown => {
      if (Array.isArray(value)) return value.map((v) => shuffle(v, flip));
      if (value !== null && typeof value === 'object') {
        const entries = Object.entries(value).map(([k, v]) => [k, shuffle(v, flip)] as const);
        return Object.fromEntries(flip ? entries.reverse() : entries);
      }
      return value;
    };
    checkProperty(
      fc.property(fc.jsonValue(), (value) => {
        const text = canonicalJson(value);
        expect(canonicalJson(shuffle(value, true))).toBe(text);
        expect(canonicalJson(JSON.parse(text))).toBe(text);
      }),
    );
  });
});
