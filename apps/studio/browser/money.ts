/**
 * How the page writes money. Amounts are dollars and cents. What is left is rounded down and what is spent is
 * rounded up, so the page never says more is left, or less is spent, than the ledger holds, and the two still add
 * up to the limit. Under a cent it says so instead of printing digits nobody reads.
 */
const dollars = (usd: number, digits: number): string =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(usd);

/** A whole amount, two decimals: a limit or a total. */
export const formatUsd = (usd: number): string => dollars(usd, 2);

/** What is left, in cents, rounded down: `$9.99` for 9.9923, `under $0.01` for 0.004. */
export function formatLeftUsd(usd: number): string {
  if (!(usd > 0)) return dollars(0, 2);
  if (usd < 0.01) return 'under $0.01';
  // The nudge keeps 9.99 (stored as 9.9899999…) from reading $9.98.
  return dollars(Math.floor(usd * 100 + 1e-9) / 100, 2);
}

/** What is spent, in cents, rounded up: `$0.01` for 0.004, nothing for 0. */
export function formatSpentUsd(usd: number): string {
  if (!(usd > 0)) return dollars(0, 2);
  return dollars(Math.ceil(usd * 100 - 1e-9) / 100, 2);
}

/** A limit: two decimals, or four when it is under a cent (a test account's limit would read as $0.00). */
export const formatCap = (usd: number): string => dollars(usd, usd < 0.01 ? 4 : 2);

/** A price as dollars, without trailing zeros: $0.035, $0.07, $2. */
export const formatPrice = (usd: number): string => `$${Number(usd.toFixed(4))}`;
