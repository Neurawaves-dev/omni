/**
 * Price table and cost. Every row cites the page it was read from and the
 * date it was checked; prices change, so a row is a snapshot, not a promise.
 * Costs are computed from the usage a provider reports. A provider that
 * reports its own cost (OpenRouter) wins over the table.
 */
import type { Cost, Usage } from './types.ts';

export type PriceTier = {
  /** US dollars per million input tokens (cached and cache-write tokens are priced separately when given). */
  inputPerMTok: number;
  /** Dollars per million input tokens served from the cache. Default: the input price. */
  cachedInputPerMTok?: number | undefined;
  /** Dollars per million input tokens written to the cache. Default: the input price. */
  cacheWritePerMTok?: number | undefined;
  /** Dollars per million output tokens, reasoning tokens included. */
  outputPerMTok: number;
};

export type PriceRow = PriceTier & {
  /** The provider family: `meta`, `cloudflare`, `openrouter` or `anthropic`. */
  provider: string;
  /** The model id as that provider takes it. A dated snapshot suffix (`-20261101`) also matches. */
  model: string;
  /** A second tier for requests whose total input tokens exceed `overInputTokens`; it replaces the first in full. */
  longContext?: (PriceTier & { overInputTokens: number }) | undefined;
  /** The page the numbers were read from. */
  source: string;
  /** The day it was read (YYYY-MM-DD). */
  checked: string;
  note?: string | undefined;
};

const META_PRICING = 'https://dev.meta.ai/docs/pricing-rate-limits';
const ANTHROPIC_PRICING = 'https://platform.claude.com/docs/en/about-claude/pricing';
const CHECKED = '2026-11-15';

/** The built-in rows. Models not listed cost `known: false` unless the provider reports a cost. */
export const PRICES: readonly PriceRow[] = Object.freeze([
  {
    provider: 'meta',
    model: 'muse-ember-1.0',
    inputPerMTok: 0.1,
    cachedInputPerMTok: 0.004,
    outputPerMTok: 0.5,
    longContext: { overInputTokens: 200_000, inputPerMTok: 0.3, cachedInputPerMTok: 0.012, outputPerMTok: 1.5 },
    source: META_PRICING,
    checked: CHECKED,
    note: 'Standard mode only. Requests over 200K input tokens, cached tokens included, are billed at the long-context rates in full.',
  },
  {
    provider: 'cloudflare',
    model: 'meta/muse-ember-1.0',
    inputPerMTok: 0.1,
    cachedInputPerMTok: 0.004,
    outputPerMTok: 0.5,
    source: 'https://developers.cloudflare.com/ai/models/meta/muse-ember-1.0',
    checked: CHECKED,
    note: 'The page lists one tier, so the long-context rates of the Meta API are not applied here.',
  },
  {
    provider: 'openrouter',
    model: 'meta/muse-ember',
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
    source: 'https://openrouter.ai/meta/muse-ember',
    checked: CHECKED,
    note: 'OpenRouter also reports the cost of each call in usage.cost, which takes precedence.',
  },
  {
    provider: 'meta',
    model: 'muse-wonder-1.0',
    inputPerMTok: 4,
    cachedInputPerMTok: 0.2,
    outputPerMTok: 20,
    source: META_PRICING,
    checked: CHECKED,
    note: 'Standard mode only.',
  },
  ...['muse-spark-1.3', 'muse-spark-1.2', 'muse-spark-1.1'].map(
    (model): PriceRow => ({
      provider: 'meta',
      model,
      inputPerMTok: 1.25,
      cachedInputPerMTok: 0.15,
      outputPerMTok: 4.25,
      source: META_PRICING,
      checked: CHECKED,
      note: 'Standard mode.',
    }),
  ),
  ...['muse-spark-1.3-contributor', 'muse-spark-1.2-contributor'].map(
    (model): PriceRow => ({
      provider: 'meta',
      model,
      inputPerMTok: 0.1,
      cachedInputPerMTok: 0.002,
      outputPerMTok: 0.2,
      source: META_PRICING,
      checked: CHECKED,
      note: 'Contributor mode: Meta may train on the prompts and replies.',
    }),
  ),
  {
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    inputPerMTok: 4,
    cachedInputPerMTok: 0.2,
    cacheWritePerMTok: 5,
    outputPerMTok: 20,
    source: ANTHROPIC_PRICING,
    checked: CHECKED,
    note: 'Cache writes at the 5 minute rate.',
  },
  {
    provider: 'anthropic',
    model: 'claude-sonnet-5-5',
    inputPerMTok: 2,
    cachedInputPerMTok: 0.1,
    cacheWritePerMTok: 2.5,
    outputPerMTok: 10,
    source: ANTHROPIC_PRICING,
    checked: CHECKED,
    note: 'Cache writes at the 5 minute rate.',
  },
  {
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    inputPerMTok: 0.1,
    cachedInputPerMTok: 0.01,
    cacheWritePerMTok: 0.125,
    outputPerMTok: 0.5,
    longContext: {
      overInputTokens: 100_000,
      inputPerMTok: 0.5,
      cachedInputPerMTok: 0.05,
      cacheWritePerMTok: 0.625,
      outputPerMTok: 2.5,
    },
    source: ANTHROPIC_PRICING,
    checked: CHECKED,
    note: 'Prompts over 100,000 tokens use the second tier. Cache writes at the 5 minute rate.',
  },
]);

/** The row for a provider family and model: the longest matching id wins, so `-contributor` rows beat their base. */
export function findPrice(provider: string, model: string, rows: readonly PriceRow[] = PRICES): PriceRow | undefined {
  const id = model.toLowerCase();
  let best: PriceRow | undefined;
  for (const row of rows) {
    if (row.provider !== provider) continue;
    const hit = id === row.model || (id.startsWith(`${row.model}-`) && /^-\d{6,8}$/.test(id.slice(row.model.length)));
    if (hit && (best === undefined || row.model.length > best.model.length)) best = row;
  }
  return best;
}

/** The cost of a usage under one row. */
export function costFromRow(usage: Usage, row: PriceRow): Cost {
  const long = row.longContext;
  const tier: PriceTier = long !== undefined && usage.inputTokens > long.overInputTokens ? long : row;
  const cached = Math.min(usage.cachedInputTokens, usage.inputTokens);
  const written = Math.min(usage.cacheWriteTokens, Math.max(0, usage.inputTokens - cached));
  const plain = Math.max(0, usage.inputTokens - cached - written);
  const usd =
    (plain * tier.inputPerMTok +
      cached * (tier.cachedInputPerMTok ?? tier.inputPerMTok) +
      written * (tier.cacheWritePerMTok ?? tier.inputPerMTok) +
      usage.outputTokens * tier.outputPerMTok) /
    1_000_000;
  return { usd, known: true, source: 'table', row: `${row.provider}/${row.model}` };
}

export type CostOptions = {
  /** Rows to search. Default: `PRICES`. `'free'`: every call costs 0 (local servers, the fake). */
  prices?: readonly PriceRow[] | 'free' | undefined;
  /** The cost the provider itself reported, in dollars. */
  providerUsd?: number | undefined;
};

/** The cost of a call: the provider's own figure, else the table, else unknown (0, `known: false`). */
export function costFor(provider: string, model: string, usage: Usage, options: CostOptions = {}): Cost {
  if (options.providerUsd !== undefined && Number.isFinite(options.providerUsd)) {
    return { usd: options.providerUsd, known: true, source: 'provider' };
  }
  if (options.prices === 'free') return { usd: 0, known: true, source: 'free' };
  const row = findPrice(provider, model, options.prices ?? PRICES);
  if (row === undefined) return { usd: 0, known: false, source: 'unknown' };
  return costFromRow(usage, row);
}

/** Add costs; the sum is unknown when any part is, and keeps the shared source when all agree. */
export function addCosts(costs: readonly Cost[]): Cost {
  if (costs.length === 0) return { usd: 0, known: true, source: 'free' };
  const usd = costs.reduce((a, c) => a + c.usd, 0);
  const known = costs.every((c) => c.known);
  const first = costs[0] as Cost;
  const same = costs.every((c) => c.source === first.source && c.row === first.row);
  return { usd, known, source: known ? (same ? first.source : 'table') : 'unknown', row: same ? first.row : undefined };
}

/** Add usages. */
export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    reasoningTokens: a.reasoningTokens + b.reasoningTokens,
    totalTokens: a.totalTokens + b.totalTokens,
    reported: a.reported || b.reported,
  };
}
