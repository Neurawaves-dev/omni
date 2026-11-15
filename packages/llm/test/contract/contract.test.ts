/**
 * Every provider passes the same adapter contract against a local mock. While
 * it runs, every console method is recorded: afterwards no recorded line may
 * contain any provider's credential (the library logs nothing at all).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { HARNESSES } from './harnesses.ts';
import { runContract } from './suite.ts';

const logged: string[] = [];
const methods = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;

beforeAll(() => {
  for (const m of methods)
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')));
});
afterAll(() => vi.restoreAllMocks());

describe('adapter contract', () => {
  for (const harness of HARNESSES) runContract(harness);

  it('covers every provider kind', () => {
    const ids = new Set(HARNESSES.map((h) => h.providerId));
    expect([...ids].sort()).toEqual([
      'anthropic',
      'cloudflare-rest',
      'fake',
      'local',
      'meta',
      'openrouter',
      'workers-ai',
    ]);
  });

  it('logged nothing, and so no credential', () => {
    expect(logged).toEqual([]);
  });
});
