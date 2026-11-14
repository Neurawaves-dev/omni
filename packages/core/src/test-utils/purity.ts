/**
 * The purity guard (R1.5). While `fn` runs, every way to read the wall clock,
 * draw unseeded randomness or schedule a timer throws OMNI_CORE_IMPURE. Calls
 * are also recorded, so code that catches the error still fails the guard.
 */
import { OmniError } from '../errors.ts';

type Trap = { target: Record<string, unknown>; key: string; descriptor: PropertyDescriptor | undefined };

const HINT =
  'Frame code must be a pure function of the IR and t. Use ctx.t or ctx.frame for time and ctx.rng for randomness.';

/** The globals the guard replaces, by the name reported in errors. */
export const GUARDED_APIS = [
  'Date.now',
  'new Date()',
  'Date()',
  'performance.now',
  'process.hrtime',
  'process.hrtime.bigint',
  'Math.random',
  'crypto.getRandomValues',
  'crypto.randomUUID',
  'setTimeout',
  'setInterval',
  'setImmediate',
] as const;

let active = false;

/**
 * Run `fn` with the wall clock, unseeded randomness and timers disabled, and
 * return its result. Throws OMNI_CORE_IMPURE if `fn` touched any of them, even
 * if it caught the error. `fn` must be synchronous.
 */
export function withPurityGuard<T>(fn: () => T): T {
  if (active) return fn();
  const g = globalThis as unknown as Record<string, unknown>;
  const violations: string[] = [];
  const traps: Trap[] = [];
  const blocked = (name: string) => {
    return (..._args: unknown[]): never => {
      violations.push(name);
      throw new OmniError('OMNI_CORE_IMPURE', `${name} was called during frame code.`, {
        hint: HINT,
        details: { api: name },
      });
    };
  };
  const replace = (target: Record<string, unknown> | undefined, key: string, value: unknown): void => {
    if (target === undefined || target === null) return;
    traps.push({ target, key, descriptor: Object.getOwnPropertyDescriptor(target, key) });
    Object.defineProperty(target, key, { value, configurable: true, writable: true, enumerable: false });
  };

  const RealDate = g.Date as DateConstructor;
  const GuardedDate = function GuardedDate(this: unknown, ...args: unknown[]) {
    if (!new.target) return blocked('Date()')();
    if (args.length === 0) return blocked('new Date()')();
    return Reflect.construct(RealDate, args, new.target);
  } as unknown as DateConstructor;
  Object.setPrototypeOf(GuardedDate, RealDate);
  Object.defineProperty(GuardedDate, 'prototype', { value: RealDate.prototype });
  Object.defineProperty(GuardedDate, 'now', { value: blocked('Date.now') });

  const perf = g.performance as Record<string, unknown> | undefined;
  const proc = g.process as Record<string, unknown> | undefined;
  const crypto = g.crypto as Record<string, unknown> | undefined;
  const hrtime = blocked('process.hrtime') as unknown as Record<string, unknown>;
  Object.defineProperty(hrtime, 'bigint', { value: blocked('process.hrtime.bigint') });

  active = true;
  try {
    replace(g, 'Date', GuardedDate);
    replace(Math as unknown as Record<string, unknown>, 'random', blocked('Math.random'));
    replace(perf, 'now', blocked('performance.now'));
    if (proc !== undefined && typeof proc.hrtime === 'function') replace(proc, 'hrtime', hrtime);
    if (crypto !== undefined) {
      replace(crypto, 'getRandomValues', blocked('crypto.getRandomValues'));
      replace(crypto, 'randomUUID', blocked('crypto.randomUUID'));
    }
    replace(g, 'setTimeout', blocked('setTimeout'));
    replace(g, 'setInterval', blocked('setInterval'));
    if (typeof g.setImmediate === 'function') replace(g, 'setImmediate', blocked('setImmediate'));
  } catch (error) {
    restore(traps);
    active = false;
    throw error;
  }

  let result: T;
  try {
    result = fn();
  } finally {
    restore(traps);
    active = false;
  }
  if (result !== null && typeof (result as { then?: unknown })?.then === 'function') {
    throw new OmniError('OMNI_CORE_IMPURE', 'withPurityGuard needs a synchronous function; it returned a promise.', {
      hint: 'Evaluate and draw synchronously inside the guard, and await outside it.',
    });
  }
  if (violations.length > 0) {
    const names = [...new Set(violations)];
    throw new OmniError('OMNI_CORE_IMPURE', `Frame code called ${names.join(', ')}.`, {
      hint: HINT,
      details: { apis: names },
    });
  }
  return result;
}

function restore(traps: Trap[]): void {
  for (let i = traps.length - 1; i >= 0; i--) {
    const trap = traps[i] as Trap;
    if (trap.descriptor !== undefined) Object.defineProperty(trap.target, trap.key, trap.descriptor);
    else delete trap.target[trap.key];
  }
  traps.length = 0;
}
