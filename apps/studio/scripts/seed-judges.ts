/**
 * Seed judge accounts (owner script). For each username it makes a random
 * password, hashes it with the studio's PBKDF2 settings, and writes SQL that
 * inserts the user (or resets the password of an existing one). The SQL holds
 * hashes only; the passwords are printed once, to stderr, for the owner to
 * hand out.
 *
 *   node scripts/seed-judges.ts judge-a judge-b [--owner name] [--cap-usd 5] [--out seed.sql]
 *   node scripts/seed-judges.ts judge-a --local      apply to the local D1 (wrangler --local), migrations first
 *
 * Without --out or --local the SQL goes to stdout. For the deployed database
 * the owner applies the file: wrangler d1 execute omni-studio --remote --file seed.sql
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashPassword, randomToken } from '../src/auth/password.ts';
import { STUDIO } from './build.ts';

const USERNAME = /^[a-z0-9][a-z0-9._-]{1,31}$/;

export type Seed = { username: string; role: 'judge' | 'owner'; password: string };

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** The SQL for a list of accounts, with fresh passwords. */
export async function seedSql(
  accounts: { username: string; role: 'judge' | 'owner' }[],
  options: { capUsd?: number; now?: number } = {},
): Promise<{ sql: string; seeds: Seed[] }> {
  const seeds: Seed[] = [];
  const lines: string[] = [];
  const now = options.now ?? Date.now();
  const cap = options.capUsd === undefined ? 'NULL' : String(Math.round(options.capUsd * 1_000_000));
  for (const { username, role } of accounts) {
    if (!USERNAME.test(username))
      throw new Error(`"${username}" is not a valid username: 2 to 32 of a-z, 0-9, ".", "_", "-".`);
    const password = randomToken(15);
    const hash = await hashPassword(password);
    const id = randomToken(12);
    lines.push(
      `INSERT INTO users (id, username, password_hash, role, cap_micros, created_at) VALUES (${quote(id)}, ${quote(username)}, ${quote(hash)}, ${quote(role)}, ${cap}, ${now})` +
        ` ON CONFLICT (username) DO UPDATE SET password_hash = excluded.password_hash, role = excluded.role, cap_micros = excluded.cap_micros, disabled = 0;`,
    );
    // A reset password ends the account's sessions.
    lines.push(
      `DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = ${quote(username)}) AND created_at < ${now};`,
    );
    seeds.push({ username, role, password });
  }
  return { sql: `${lines.join('\n')}\n`, seeds };
}

function parseArgs(argv: string[]) {
  const accounts: { username: string; role: 'judge' | 'owner' }[] = [];
  let out: string | undefined;
  let local = false;
  let capUsd: number | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === '--out') out = argv[++i];
    else if (a === '--local') local = true;
    else if (a === '--owner') accounts.push({ username: String(argv[++i]), role: 'owner' });
    else if (a === '--cap-usd') capUsd = Number(argv[++i]);
    else if (a.startsWith('--')) throw new Error(`Unknown option ${a}.`);
    else accounts.push({ username: a, role: 'judge' });
  }
  if (accounts.length === 0) throw new Error('Name at least one username.');
  if (capUsd !== undefined && !(Number.isFinite(capUsd) && capUsd >= 0))
    throw new Error('--cap-usd must be a number >= 0.');
  return { accounts, out, local, capUsd };
}

function wrangler(args: string[]): void {
  const bin = join(STUDIO, 'node_modules/.bin/wrangler');
  const run = spawnSync(bin, args, {
    cwd: STUDIO,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  });
  if (run.status !== 0) throw new Error(`wrangler ${args.join(' ')} failed (exit ${run.status}).`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const { accounts, out, local, capUsd } = parseArgs(process.argv.slice(2));
    const { sql, seeds } = await seedSql(accounts, capUsd === undefined ? {} : { capUsd });
    if (local) {
      const dir = mkdtempSync(join(tmpdir(), 'omni-seed-'));
      try {
        const file = join(dir, 'seed.sql');
        writeFileSync(file, sql, { mode: 0o600 });
        // --local only: this never touches a Cloudflare account.
        wrangler(['d1', 'migrations', 'apply', 'omni-studio', '--local']);
        wrangler(['d1', 'execute', 'omni-studio', '--local', '--file', file]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    } else if (out !== undefined) writeFileSync(out, sql, { mode: 0o600 });
    else process.stdout.write(sql);
    process.stderr.write(`\nAccounts (passwords are shown once; hand each to its judge):\n`);
    for (const s of seeds) process.stderr.write(`  ${s.username.padEnd(20)} ${s.role.padEnd(6)} ${s.password}\n`);
  } catch (error) {
    process.stderr.write(`seed-judges: ${(error as Error).message}\n`);
    process.exit(1);
  }
}
