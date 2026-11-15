import { describe, expect, it } from 'vitest';
import { addCosts, costFor, costFromRow, findPrice, PRICES } from './pricing.ts';
import { EMPTY_USAGE, type Usage } from './types.ts';

const usage = (u: Partial<Usage>): Usage => ({ ...EMPTY_USAGE, reported: true, ...u });

describe('price table', () => {
  it('cites a source page and a check date for every row', () => {
    expect(PRICES.length).toBeGreaterThanOrEqual(10);
    for (const row of PRICES) {
      expect(row.source, `${row.provider}/${row.model}`).toMatch(/^https:\/\/[a-z.]+\//);
      expect(row.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(row.inputPerMTok).toBeGreaterThan(0);
      expect(row.outputPerMTok).toBeGreaterThan(0);
    }
  });

  it('prices Muse Ember at 0.10 input, 0.004 cached and 0.50 output per million tokens', () => {
    for (const [provider, model] of [
      ['meta', 'muse-ember-1.0'],
      ['cloudflare', 'meta/muse-ember-1.0'],
    ] as const) {
      const row = findPrice(provider, model);
      expect(row).toMatchObject({ inputPerMTok: 0.1, cachedInputPerMTok: 0.004, outputPerMTok: 0.5 });
    }
    // 150k input tokens (30k of them cached) and 100k output tokens: under the 200K long-context line.
    const cost = costFor(
      'meta',
      'muse-ember-1.0',
      usage({ inputTokens: 150_000, cachedInputTokens: 30_000, outputTokens: 100_000 }),
    );
    expect(cost).toMatchObject({ known: true, source: 'table', row: 'meta/muse-ember-1.0' });
    expect(cost.usd).toBeCloseTo((120_000 * 0.1 + 30_000 * 0.004 + 100_000 * 0.5) / 1e6, 10);
  });

  it('bills the whole request at the long-context rates above 200K input tokens (Ember, Haiku at 100K)', () => {
    const at200k = costFor('meta', 'muse-ember-1.0', usage({ inputTokens: 200_000 }));
    expect(at200k.usd).toBeCloseTo(0.02, 10);
    const over = costFor(
      'meta',
      'muse-ember-1.0',
      usage({ inputTokens: 200_001, cachedInputTokens: 1, outputTokens: 1000 }),
    );
    expect(over.usd).toBeCloseTo((200_000 * 0.3 + 1 * 0.012 + 1000 * 1.5) / 1e6, 10);
    expect(costFor('anthropic', 'claude-haiku-5-5', usage({ inputTokens: 100_001 })).usd).toBeCloseTo(
      (100_001 * 0.5) / 1e6,
      10,
    );
  });

  it('prices cache reads and writes separately for Anthropic', () => {
    const row = findPrice('anthropic', 'claude-opus-5-5');
    if (row === undefined) throw new Error('missing row');
    const c = costFromRow(
      usage({ inputTokens: 1000, cachedInputTokens: 300, cacheWriteTokens: 200, outputTokens: 100 }),
      row,
    );
    expect(c.usd).toBeCloseTo((500 * 4 + 300 * 0.2 + 200 * 5 + 100 * 20) / 1e6, 10);
  });

  it('matches the longest model id, and dated snapshots, but not other suffixes', () => {
    expect(findPrice('meta', 'muse-spark-1.3-contributor')?.outputPerMTok).toBe(0.2);
    expect(findPrice('meta', 'muse-spark-1.3')?.outputPerMTok).toBe(4.25);
    expect(findPrice('anthropic', 'claude-sonnet-5-5-20261101')?.model).toBe('claude-sonnet-5-5');
    expect(findPrice('anthropic', 'claude-sonnet-5-5-turbo')).toBeUndefined();
    expect(findPrice('meta', 'MUSE-EMBER-1.0')).toBeDefined();
    expect(findPrice('openrouter', 'muse-ember-1.0')).toBeUndefined();
  });

  it('lets the provider\'s own cost win, treats "free" as known zero, and flags unknown models', () => {
    expect(costFor('openrouter', 'meta/muse-ember', usage({ inputTokens: 10 }), { providerUsd: 0.5 })).toEqual({
      usd: 0.5,
      known: true,
      source: 'provider',
    });
    expect(costFor('local', 'x', usage({ inputTokens: 10 }), { prices: 'free' })).toEqual({
      usd: 0,
      known: true,
      source: 'free',
    });
    expect(costFor('local', 'x', usage({ inputTokens: 10 }))).toEqual({ usd: 0, known: false, source: 'unknown' });
  });

  it('adds costs and flags a sum with an unknown part', () => {
    const a = costFor('meta', 'muse-ember-1.0', usage({ inputTokens: 1000 }));
    expect(addCosts([a, a]).usd).toBeCloseTo(a.usd * 2, 12);
    expect(addCosts([a, { usd: 0, known: false, source: 'unknown' }]).known).toBe(false);
  });
});
