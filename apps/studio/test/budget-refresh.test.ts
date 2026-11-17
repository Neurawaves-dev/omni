/** The page's copy of the budget follows the ledger: a read that finishes after a newer one was shown is dropped (F06). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Budget, budgetStore, refreshBudget } from '../browser/session.ts';

const scope = (spent: number) => ({ spentUsd: spent, capUsd: 10, remainingUsd: 10 - spent });
const ledger = (spent: number): Budget => ({ studio: scope(0), user: scope(spent) });

afterEach(() => {
  vi.unstubAllGlobals();
  budgetStore.set({ budget: null, hold: null });
});

describe('refreshBudget', () => {
  it('shows the newest read even when an older one answers last', async () => {
    const waiting: ((response: Response) => void)[] = [];
    vi.stubGlobal(
      'fetch',
      () =>
        new Promise<Response>((resolve) => {
          waiting.push(resolve);
        }),
    );
    const duringHold = refreshBudget();
    const afterRelease = refreshBudget();
    // The read made after the hold was given back answers first, then the one made while it was held.
    waiting[1]?.(Response.json(ledger(0)));
    await afterRelease;
    waiting[0]?.(Response.json(ledger(2)));
    await duringHold;
    expect(budgetStore.get().budget?.user.spentUsd).toBe(0);
  });

  it('keeps what is shown when a read fails', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json(ledger(1))));
    await refreshBudget();
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    await refreshBudget();
    expect(budgetStore.get().budget?.user.spentUsd).toBe(1);
  });
});
