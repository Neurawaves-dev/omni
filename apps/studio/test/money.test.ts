/** How the page writes money: cents, what is left rounded down, what is spent rounded up. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatCap, formatLeftUsd, formatSpentUsd, formatUsd } from '../browser/money.ts';
import { type Budget, formatLeft } from '../browser/session.ts';

describe('money', () => {
  it('shows what is left in cents, rounded down', () => {
    expect(formatLeftUsd(9.9923)).toBe('$9.99');
    expect(formatLeftUsd(9.9988)).toBe('$9.99');
    expect(formatLeftUsd(10)).toBe('$10.00');
    expect(formatLeftUsd(9.99)).toBe('$9.99');
    expect(formatLeftUsd(0.5)).toBe('$0.50');
    expect(formatLeftUsd(1234.5)).toBe('$1,234.50');
  });

  it('says "under $0.01" for a fraction of a cent, and $0.00 for nothing', () => {
    expect(formatLeftUsd(0.004)).toBe('under $0.01');
    expect(formatLeftUsd(0)).toBe('$0.00');
    expect(formatLeftUsd(-0.2)).toBe('$0.00');
    expect(formatLeftUsd(Number.NaN)).toBe('$0.00');
  });

  it('shows what is spent in cents, rounded up', () => {
    expect(formatSpentUsd(0)).toBe('$0.00');
    expect(formatSpentUsd(0.0008)).toBe('$0.01');
    expect(formatSpentUsd(0.0123)).toBe('$0.02');
    expect(formatSpentUsd(0.02)).toBe('$0.02');
  });

  it('keeps tiny limits readable', () => {
    expect(formatCap(0.0002)).toBe('$0.0002');
    expect(formatCap(10)).toBe('$10.00');
    expect(formatUsd(50)).toBe('$50.00');
  });

  it('never claims more is left, or less is spent, than the ledger holds', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.01, max: 1000, noNaN: true }), (usd) => {
        const left = Number(formatLeftUsd(usd).replace(/[$,]/g, ''));
        const spent = Number(formatSpentUsd(usd).replace(/[$,]/g, ''));
        expect(left).toBeLessThanOrEqual(usd + 1e-9);
        expect(left).toBeGreaterThan(usd - 0.0100001);
        expect(spent).toBeGreaterThanOrEqual(usd - 1e-9);
        expect(spent).toBeLessThan(usd + 0.0100001);
      }),
      { numRuns: 200 },
    );
  });

  it('reads the smaller of the user limit and the studio total', () => {
    const budget: Budget = {
      studio: { spentUsd: 1, capUsd: 50, remainingUsd: 49 },
      user: { spentUsd: 0.0077, capUsd: 10, remainingUsd: 9.9923 },
    };
    expect(formatLeft(budget)).toBe('$9.99');
    expect(formatLeft({ ...budget, studio: { spentUsd: 49.999, capUsd: 50, remainingUsd: 0.001 } })).toBe(
      'under $0.01',
    );
  });
});
