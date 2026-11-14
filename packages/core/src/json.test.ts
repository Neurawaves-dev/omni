import { describe, expect, it } from 'vitest';
import { blake3Hex, hashJson } from './hash.ts';
import { canonicalJson, deepFreeze, jsonEqual, parseJson } from './json.ts';

describe('canonicalJson', () => {
  it('sorts keys, drops undefined and writes no whitespace', () => {
    expect(canonicalJson({ b: 1, a: [true, null, 'x'], c: undefined, A: { z: 1, y: 2 } })).toBe(
      '{"A":{"y":2,"z":1},"a":[true,null,"x"],"b":1}',
    );
  });

  it('normalizes numbers', () => {
    expect(canonicalJson([-0, 0, 1.5, 1e21, 1e-7, 100])).toBe('[0,0,1.5,1e+21,1e-7,100]');
  });

  it('escapes strings like JSON.stringify', () => {
    expect(canonicalJson({ 'é\n': '"\u2028' })).toBe(JSON.stringify({ 'é\n': '"\u2028' }));
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['a function', () => 1],
    ['undefined in an array', [1, undefined]],
    ['a Date', new Date(0)],
    ['a Map', new Map()],
    ['a bigint', 1n],
  ])('rejects %s', (_name, value) => {
    expect(() => canonicalJson(value)).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_NOT_SERIALIZABLE' }));
  });

  it('rejects cycles but allows shared subtrees', () => {
    const shared = { x: 1 };
    expect(canonicalJson({ a: shared, b: shared })).toBe('{"a":{"x":1},"b":{"x":1}}');
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(() => canonicalJson(cycle)).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_NOT_SERIALIZABLE' }));
  });

  it('reports the path of the bad value', () => {
    expect(() => canonicalJson({ a: { b: [0, Number.NaN] } })).toThrowError(
      expect.objectContaining({ path: '$.a.b[1]' }),
    );
  });
});

describe('json helpers', () => {
  it('parseJson throws OMNI_CORE_PARSE on bad text', () => {
    expect(parseJson('{"a":1}')).toEqual({ a: 1 });
    expect(() => parseJson('{a:1}')).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_PARSE' }));
  });

  it('deepFreeze freezes nested objects', () => {
    const value = deepFreeze({ a: { b: [1, 2] } });
    expect(Object.isFrozen(value.a.b)).toBe(true);
  });

  it('jsonEqual compares structurally', () => {
    expect(jsonEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(jsonEqual({ a: 1 }, { a: 1, b: undefined })).toBe(true);
    expect(jsonEqual([1], { 0: 1 })).toBe(false);
  });
});

describe('BLAKE3', () => {
  it('matches the published test vector for the empty input', () => {
    expect(blake3Hex('')).toBe('af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262');
  });

  it('hashes JSON canonically, so key order does not matter', () => {
    expect(hashJson({ a: 1, b: 2 })).toBe(hashJson({ b: 2, a: 1 }));
    expect(hashJson({ a: 1 })).not.toBe(hashJson({ a: 2 }));
  });
});
