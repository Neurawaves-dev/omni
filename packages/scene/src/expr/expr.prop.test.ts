/**
 * Expression properties (T18): printing round-trips, evaluation is
 * deterministic under the purity guard, and no source reaches a global, a
 * prototype or a host object.
 */
import { isOmniError } from '@omni/core';
import { withPurityGuard } from '@omni/core/test-utils';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkProperty } from '../../../core/test/property.ts';
import { fakeContext } from '../../test/context.ts';
import { anyExpr, hostileSource, lookupSource, numericSource } from '../../test/expr-arbitraries.ts';
import { stripPositions } from './ast.ts';
import { compileExpr } from './language.ts';
import { parseExpr } from './parser.ts';
import { printExpr } from './printer.ts';

const same = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
    : Object.is(a, b);

/** Allowed results: what core can normalize for a prop. Never a function or a host object. */
function plainValue(v: unknown): boolean {
  if (v === null || ['number', 'string', 'boolean'].includes(typeof v)) return true;
  if (Array.isArray(v)) return v.every(plainValue);
  if (typeof v === 'object') return Object.getPrototypeOf(v) === Object.prototype && Object.values(v).every(plainValue);
  return false;
}

describe('expression properties', () => {
  it('parse(print(x)) equals x, and printing is idempotent', () => {
    checkProperty(
      fc.property(anyExpr, (e) => {
        const text = printExpr(e);
        const back = stripPositions(parseExpr(text));
        expect(back).toEqual(e);
        expect(printExpr(back)).toBe(text);
      }),
    );
  });

  it('evaluates deterministically under the purity guard', () => {
    let values = 0;
    let runs = 0;
    checkProperty(
      fc.property(numericSource, fc.double({ min: 0, max: 10, noNaN: true }), fc.nat(), (src, t, seed) => {
        const fn = compileExpr(src);
        const options = { t, frame: Math.floor(t * 30), seed };
        const run = () => {
          try {
            return { value: fn(fakeContext(options)) };
          } catch (error) {
            if (!isOmniError(error)) throw error;
            return { code: error.code };
          }
        };
        const first = withPurityGuard(run);
        const second = withPurityGuard(run);
        runs++;
        if ('value' in first) values++;
        if ('value' in first) {
          expect(typeof first.value).toBe('number');
          expect(same(first.value, (second as { value: unknown }).value)).toBe(true);
        } else expect(second).toEqual(first);
      }),
    );
    // Most generated expressions evaluate to a number; the rest fail the same way twice.
    expect(values / runs).toBeGreaterThan(0.9);
  });

  it('never reaches globals or prototypes from any source', () => {
    const before = Object.getOwnPropertyNames(Object.prototype).join();
    checkProperty(
      fc.property(fc.oneof(hostileSource, lookupSource), (src) => {
        let fn: ReturnType<typeof compileExpr>;
        try {
          fn = compileExpr(src);
        } catch (error) {
          expect(isOmniError(error) && error.code.startsWith('OMNI_SCENE_EXPR_')).toBe(true);
          return;
        }
        try {
          const value = withPurityGuard(() => fn(fakeContext({ others: { other: { x: 1 } } })));
          expect(plainValue(value)).toBe(true);
        } catch (error) {
          expect(isOmniError(error), String(error)).toBe(true);
        }
      }),
      { numRuns: 2000 },
    );
    expect(Object.getOwnPropertyNames(Object.prototype).join()).toBe(before);
  });
});
