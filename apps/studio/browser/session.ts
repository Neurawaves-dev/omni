/**
 * Who is signed in, and what is left to spend. The server owns both; this keeps
 * the page's copy and refreshes it. When any call finds the session gone (401),
 * the page returns to sign-in with a notice that says so.
 */
import { api, setCsrf, setSessionLostHandler } from './api.ts';
import { createStore } from './store.ts';

export type User = { id: string; username: string; role: 'judge' | 'owner' };
type Me = { user: User; csrf: string; expiresAt: number };

export type AuthState = {
  status: 'loading' | 'out' | 'in';
  user: User | null;
  /** Why the page shows sign-in: the session ended while it was open, or the user signed out. */
  notice: 'expired' | 'signed-out' | null;
};

export const authStore = createStore<AuthState>({ status: 'loading', user: null, notice: null });

function enter(me: Me): void {
  setCsrf(me.csrf);
  authStore.set({ status: 'in', user: me.user, notice: null });
  void refreshBudget();
}

/** The first thing the app does: is there a live session? */
export async function bootstrap(): Promise<void> {
  // Coming back to the tab is when an ended session shows itself: ask the ledger, which needs one.
  const back = () => {
    if (authStore.get().status === 'in') void refreshBudget();
  };
  addEventListener('focus', back);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') back();
  });
  setSessionLostHandler(() => {
    if (authStore.get().status !== 'in') return;
    setCsrf('');
    authStore.set({ status: 'out', user: null, notice: 'expired' });
  });
  try {
    enter(await api<Me>('/api/auth/me', {}));
  } catch {
    authStore.set({ status: 'out', user: null, notice: null });
  }
}

/** Sign in. Throws the server's ApiError (wrong credentials, rate limited) for the form to show. */
export async function signIn(username: string, password: string): Promise<void> {
  enter(await api<Me>('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }));
}

export async function signOut(): Promise<void> {
  await api('/api/auth/logout', { method: 'POST', body: '{}' }).catch(() => undefined);
  setCsrf('');
  budgetStore.set({ budget: null });
  authStore.set({ status: 'out', user: null, notice: 'signed-out' });
}

/** One scope of the ledger, in USD. */
export type Scope = { spentUsd: number; capUsd: number; remainingUsd: number };
export type Budget = { studio: Scope; user: Scope; session?: Scope & { id: string } };

export const budgetStore = createStore<{ budget: Budget | null }>({ budget: null });

/** Read the ledger again (after each turn). A failure keeps the last known numbers. */
export async function refreshBudget(sessionId?: string): Promise<void> {
  try {
    const budget = await api<Budget>(
      `/api/budget${sessionId === undefined ? '' : `?session=${encodeURIComponent(sessionId)}`}`,
    );
    budgetStore.set({ budget });
  } catch {
    // Keep what is shown; the next call tries again.
  }
}

/** What the user can still spend: the smaller of their own limit and the studio's total. */
export const remainingUsd = (b: Budget): number => Math.min(b.user.remainingUsd, b.studio.remainingUsd);

/** The share of the limit that is left, 0 to 1, for the meter. */
export function remainingShare(b: Budget): number {
  const scope = b.user.remainingUsd <= b.studio.remainingUsd ? b.user : b.studio;
  return scope.capUsd <= 0 ? 0 : Math.max(0, Math.min(1, scope.remainingUsd / scope.capUsd));
}

export const formatUsd = (usd: number): string =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(usd);

/**
 * An amount, with more digits while little has been spent, so each turn of a lesson visibly changes what is left
 * ($9.9988 after the first turn, $9.972 after a few, $9.12 once a dollar is gone).
 */
export function formatPrecise(usd: number, spentUsd: number): string {
  const small = usd > 0 && usd < 0.01;
  const digits = small ? 4 : spentUsd <= 0 ? 2 : spentUsd < 0.01 ? 4 : spentUsd < 1 ? 3 : 2;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(usd);
}

/** What the user can still spend, with the digits that show what has been spent. */
export function formatLeft(b: Budget): string {
  const scope = b.user.remainingUsd <= b.studio.remainingUsd ? b.user : b.studio;
  return formatPrecise(scope.remainingUsd, scope.spentUsd);
}

/** A limit: two decimals, or four when it is under a cent (a test account's limit would read as $0.00). */
export const formatCap = (usd: number): string =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: usd < 0.01 ? 4 : 2,
    maximumFractionDigits: usd < 0.01 ? 4 : 2,
  }).format(usd);
