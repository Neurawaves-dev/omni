import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { blake3Hex } from './hash.ts';
import { encodeUtf8, utf8Bytes } from './utf8.ts';

describe('UTF-8 without TextEncoder', () => {
  it('gives the bytes TextEncoder gives, lone surrogates included (300 cases)', () => {
    const native = new TextEncoder();
    const text = fc.oneof(
      fc.string({ unit: 'binary', maxLength: 64 }),
      fc.string({ unit: 'grapheme', maxLength: 32 }),
      fc.array(fc.integer({ min: 0, max: 0xffff }), { maxLength: 48 }).map((u) => String.fromCharCode(...u)),
    );
    fc.assert(
      fc.property(text, (s) => {
        expect(encodeUtf8(s)).toEqual(native.encode(s));
        expect(utf8Bytes(s)).toEqual(native.encode(s));
      }),
      { numRuns: 300 },
    );
  });

  it('keeps string hashes unchanged', () => {
    expect(blake3Hex('omni')).toBe(blake3Hex(String.fromCharCode(0x6f, 0x6d, 0x6e, 0x69)));
    expect(encodeUtf8('\ud83c')).toEqual(Uint8Array.of(0xef, 0xbf, 0xbd));
    expect(encodeUtf8('ح😀')).toEqual(new TextEncoder().encode('ح😀'));
  });
});
