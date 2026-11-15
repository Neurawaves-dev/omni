/**
 * The part of D1's client API the studio uses. `env.DB` satisfies it, and so
 * does the D1 proxy Miniflare hands to Node tests, so the ledger and the auth
 * store run unchanged against the local Workers runtime.
 */
export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta: { changes: number } }>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}

export interface Db {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<unknown[]>;
}

/** 16 random bytes as hex: ids for ledger rows, renders and live sessions. */
export function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
