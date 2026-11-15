import { describe, expect, it } from 'vitest';
import { comp } from '../../test/helpers.ts';
import { rect } from '../builders/nodes.ts';
import { evaluate } from '../evaluate/evaluate.ts';
import { GUARDED_APIS, withPurityGuard } from './index.ts';

const g = globalThis as unknown as Record<string, unknown>;

const calls: Record<(typeof GUARDED_APIS)[number], () => unknown> = {
  'Date.now': () => Date.now(),
  'new Date()': () => new Date(),
  'Date()': () => (g.Date as () => string)(),
  'performance.now': () => performance.now(),
  'process.hrtime': () => process.hrtime(),
  'process.hrtime.bigint': () => process.hrtime.bigint(),
  'Math.random': () => Math.random(),
  'crypto.getRandomValues': () => crypto.getRandomValues(new Uint8Array(4)),
  'crypto.randomUUID': () => crypto.randomUUID(),
  setTimeout: () => setTimeout(() => {}, 0),
  setInterval: () => setInterval(() => {}, 1000),
  setImmediate: () => setImmediate(() => {}),
};

describe('withPurityGuard', () => {
  it.each(GUARDED_APIS)('fails when frame code calls %s', (api) => {
    expect(() => withPurityGuard(calls[api])).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_IMPURE' }));
  });

  it('fails even when the frame code swallows the error', () => {
    const sneaky = () => {
      try {
        return Math.random();
      } catch {
        return 0.5;
      }
    };
    expect(() => withPurityGuard(sneaky)).toThrowError(
      expect.objectContaining({ code: 'OMNI_CORE_IMPURE', details: { apis: ['Math.random'] } }),
    );
  });

  it('fails evaluation when an expression reads the clock', () => {
    const ir = comp([rect({ id: 'r', fill: '#fff', x: () => Date.now() % 100 })]);
    expect(() => withPurityGuard(() => evaluate(ir, 0))).toThrowError(
      expect.objectContaining({ code: 'OMNI_CORE_IMPURE' }),
    );
  });

  it('passes pure code through and returns its result', () => {
    const ir = comp([rect({ id: 'r', fill: '#fff', x: (ctx) => ctx.rng.next() + new Date(0).getTime() })]);
    const state = withPurityGuard(() => evaluate(ir, 1));
    expect(state.ops).toHaveLength(1);
  });

  it('restores every global afterwards, also after a failure', () => {
    const before = {
      now: Date.now,
      Date,
      random: Math.random,
      perf: performance.now,
      timeout: setTimeout,
      crypto: crypto.getRandomValues,
    };
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'setTimeout');
    expect(() => withPurityGuard(() => Math.random())).toThrow();
    withPurityGuard(() => 1);
    expect({
      now: Date.now,
      Date,
      random: Math.random,
      perf: performance.now,
      timeout: setTimeout,
      crypto: crypto.getRandomValues,
    }).toEqual(before);
    expect(Object.getOwnPropertyDescriptor(globalThis, 'setTimeout')).toEqual(descriptor);
    expect(typeof Date.now()).toBe('number');
    expect(new Date(5).getTime()).toBe(5);
  });

  it('keeps Date usable with explicit arguments and instanceof', () => {
    const value = withPurityGuard(() => new Date(Date.UTC(2026, 0, 1)));
    expect(value).toBeInstanceOf(Date);
    expect(value.toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });

  it('rejects async functions', () => {
    expect(() => withPurityGuard(async () => 1)).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_IMPURE' }));
  });
});
