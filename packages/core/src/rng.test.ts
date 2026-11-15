import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkProperty } from '../test/property.ts';
import { Pcg32, rng, rngFactory } from './rng.ts';

/** The PCG32 reference algorithm with BigInt, for cross-checking the 32-bit limb version. */
function referencePcg32(initState: bigint, initSeq: bigint) {
  const MASK = (1n << 64n) - 1n;
  let state = 0n;
  const inc = ((initSeq << 1n) | 1n) & MASK;
  const next = (): number => {
    const old = state;
    state = (old * 6364136223846793005n + inc) & MASK;
    const xorshifted = Number((((old >> 18n) ^ old) >> 27n) & 0xffffffffn);
    const rot = Number(old >> 59n);
    return ((xorshifted >>> rot) | (xorshifted << (-rot & 31))) >>> 0;
  };
  next();
  state = (state + initState) & MASK;
  next();
  return next;
}

const halves = (v: bigint): [number, number] => [Number(v >> 32n), Number(v & 0xffffffffn)];

describe('Pcg32', () => {
  it('matches the reference output for pcg32_srandom(42, 54)', () => {
    const pcg = new Pcg32([0, 42], [0, 54]);
    const out = Array.from({ length: 6 }, () => pcg.nextUint32().toString(16).padStart(8, '0'));
    expect(out).toEqual(['a15c02b7', '7b47f409', 'ba1d3330', '83d2f293', 'bfa4784b', 'cbed606e']);
  });

  it('matches a BigInt implementation for any 64-bit seed', () => {
    checkProperty(
      fc.property(
        fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }),
        fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }),
        (s, q) => {
          const pcg = new Pcg32(halves(s), halves(q));
          const ref = referencePcg32(s, q);
          for (let i = 0; i < 16; i++) expect(pcg.nextUint32()).toBe(ref());
        },
      ),
    );
  });
});

describe('rng(seed, nodeId, prop)', () => {
  it('gives the same sequence for the same arguments', () => {
    checkProperty(
      fc.property(fc.integer({ min: 0, max: 0xffffffff }), fc.string(), fc.string(), (seed, node, prop) => {
        const a = rng(seed, node, prop);
        const b = rng(seed, node, prop);
        for (let i = 0; i < 8; i++) expect(a.next()).toBe(b.next());
      }),
    );
  });

  it('gives independent streams per node and prop', () => {
    const a = rng(1, 'card', 'x');
    const values = [rng(1, 'card', 'y'), rng(1, 'other', 'x'), rng(2, 'card', 'x')].map((r) => r.uint32());
    for (const v of values) expect(v).not.toBe(a.uint32());
  });

  it('produces floats in [0, 1) with a plausible mean', () => {
    const r = rng(7, 'n', 'p');
    let sum = 0;
    for (let i = 0; i < 20000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      sum += v;
    }
    expect(Math.abs(sum / 20000 - 0.5)).toBeLessThan(0.01);
  });

  it('has range, int, chance, pick, normal and fork helpers', () => {
    const r = rng(3, 'n', 'p');
    for (let i = 0; i < 200; i++) {
      const v = r.range(-5, 5);
      expect(v).toBeGreaterThanOrEqual(-5);
      expect(v).toBeLessThan(5);
      const n = r.int(2, 4);
      expect([2, 3, 4]).toContain(n);
      expect(['a', 'b']).toContain(r.pick(['a', 'b']));
      expect(typeof r.chance(0.3)).toBe('boolean');
      expect(Number.isFinite(r.normal(0, 1))).toBe(true);
    }
    expect(rng(3, 'n', 'p').fork(12).next()).toBe(rng(3, 'n', 'p').fork(12).next());
    expect(rng(3, 'n', 'p').fork(12).next()).not.toBe(rng(3, 'n', 'p').fork(13).next());
    expect(() => r.pick([])).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_BAD_VALUE' }));
  });

  it('rejects seeds that are not unsigned 32-bit integers', () => {
    for (const seed of [-1, 1.5, 2 ** 32]) {
      expect(() => rng(seed, 'n', 'p')).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_BAD_VALUE' }));
    }
  });

  it('rngFactory gives fresh streams equal to rng()', () => {
    const make = rngFactory(11);
    const a = make('node', 'x');
    const b = make('node', 'x');
    const ref = rng(11, 'node', 'x');
    for (let i = 0; i < 5; i++) {
      const v = ref.next();
      expect(a.next()).toBe(v);
      expect(b.next()).toBe(v);
    }
    expect(make('node', 'x').fork(3).next()).toBe(rng(11, 'node', 'x').fork(3).next());
  });
});
