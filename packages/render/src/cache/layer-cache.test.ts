import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkProperty } from '../../../core/test/property.ts';
import { LayerCache } from './layer-cache.ts';

class Fake {
  deleted = 0;
  readonly name: string;
  constructor(name: string) {
    this.name = name;
  }
  delete(): void {
    this.deleted++;
  }
}

describe('LayerCache', () => {
  it('evicts least recently used entries to stay under its byte budget', () => {
    const cache = new LayerCache<Fake>(100);
    const a = new Fake('a');
    const b = new Fake('b');
    const c = new Fake('c');
    expect(cache.set('a', a, 40, true)).toBe(true);
    expect(cache.set('b', b, 40, true)).toBe(true);
    expect(cache.get('a')).toBe(a);
    expect(cache.set('c', c, 40, true)).toBe(true);
    expect(cache.keys()).toEqual(['a', 'c']);
    expect(b.deleted).toBe(1);
    expect(cache.stats).toMatchObject({ entries: 2, bytes: 80, evictions: 1, hits: 1 });
  });

  it('refuses values larger than the whole budget and leaves them with the caller', () => {
    const cache = new LayerCache<Fake>(100);
    const big = new Fake('big');
    expect(cache.set('big', big, 101, true)).toBe(false);
    expect(big.deleted).toBe(0);
    expect(cache.stats).toMatchObject({ entries: 0, oversized: 1 });
  });

  it('counts misses and replaces entries under the same key', () => {
    const cache = new LayerCache<Fake>(100);
    expect(cache.get('x')).toBeUndefined();
    const one = new Fake('1');
    const two = new Fake('2');
    cache.set('x', one, 10, true);
    cache.set('x', two, 20, true);
    expect(one.deleted).toBe(1);
    expect(cache.stats).toMatchObject({ misses: 1, bytes: 20, entries: 1 });
  });

  it('never offers entries of subtrees with TS expressions for persistence', () => {
    const cache = new LayerCache<Fake>(100);
    cache.set('static', new Fake('s'), 10, true);
    cache.set('with-expr', new Fake('e'), 10, false);
    expect(cache.persistableKeys()).toEqual(['static']);
  });

  it('deletes everything on clear', () => {
    const cache = new LayerCache<Fake>(100);
    const values = [new Fake('a'), new Fake('b')];
    values.forEach((v, i) => {
      cache.set(String(i), v, 10, true);
    });
    cache.clear();
    expect(values.map((v) => v.deleted)).toEqual([1, 1]);
    expect(cache.stats.bytes).toBe(0);
  });

  it('keeps bytes within budget and deletes each evicted value exactly once (property)', () => {
    checkProperty(
      fc.property(
        fc.integer({ min: 0, max: 500 }),
        fc.array(fc.tuple(fc.integer({ min: 0, max: 9 }), fc.integer({ min: 0, max: 300 }), fc.boolean()), {
          maxLength: 60,
        }),
        (budget, ops) => {
          const cache = new LayerCache<Fake>(budget);
          const all: Fake[] = [];
          for (const [k, bytes, read] of ops) {
            const key = `k${k}`;
            if (read) {
              cache.get(key);
              continue;
            }
            const value = new Fake(key);
            all.push(value);
            const stored = cache.set(key, value, bytes, true);
            if (!stored) value.delete();
            expect(cache.stats.bytes).toBeLessThanOrEqual(budget);
          }
          cache.clear();
          for (const value of all) expect(value.deleted).toBe(1);
        },
      ),
    );
  });
});
