/** Package rules: documented error codes, no vendor names, a Worker bundle without Node modules, and the seeding script. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanText, VENDOR_RULES } from '../../../scripts/scan-patterns.ts';
import { DIST } from '../scripts/build.ts';
import type { LocalStudio } from '../scripts/local-runtime.ts';
import { seedSql } from '../scripts/seed-judges.ts';
import { STUDIO_ERRORS, studioError } from '../src/errors.ts';
import { Client, start } from './client.ts';

const STUDIO = fileURLToPath(new URL('..', import.meta.url));
const ROOT = join(STUDIO, '../..');

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory())
      return e.name === 'node_modules' || e.name === 'dist' || e.name === '.wrangler' ? [] : files(full);
    return /\.(ts|md|sql|jsonc|json)$/.test(e.name) ? [full] : [];
  });
}

describe('@omni/studio', () => {
  it('documents every OMNI_STUDIO_* code in errors.md', () => {
    const doc = readFileSync(join(ROOT, 'docs/agents/errors.md'), 'utf8');
    for (const code of Object.keys(STUDIO_ERRORS)) expect(doc, code).toContain(`### ${code}`);
    expect(studioError('OMNI_STUDIO_BUDGET', 'x').docAnchor).toBe('docs/agents/errors.md#omni_studio_budget');
  });

  it('names no voice or voice-agent vendor in its code, docs or task entry', () => {
    const targets = [
      ...files(STUDIO),
      join(ROOT, 'docs/agents/studio.md'),
      join(ROOT, 'docs/progress/entries/T22.md'),
      join(ROOT, 'scripts/scan-patterns.ts'),
      join(ROOT, 'scripts/secret-scan.ts'),
    ].filter((f) => existsSync(f));
    expect(targets.length).toBeGreaterThan(30);
    for (const file of targets) expect(scanText(readFileSync(file, 'utf8'), file, VENDOR_RULES), file).toEqual([]);
  });

  it('bundles a Worker that imports nothing but the runtime', () => {
    const worker = readFileSync(join(DIST, 'worker.js'), 'utf8');
    const imports = [
      ...worker.matchAll(
        /(?:^|[\s;])(?:import|export)\s[^;]*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g,
      ),
    ].map((m) => m[1] ?? m[2]);
    expect([...new Set(imports)]).toEqual(['cloudflare:workers']);
    expect(worker).not.toMatch(/canvaskit/i);
  });
});

describe('seed-judges', () => {
  let studio: LocalStudio;
  beforeAll(async () => {
    studio = await start();
  });
  afterAll(() => studio.dispose());

  const apply = async (sql: string) => {
    for (const statement of sql.split('\n').filter((l) => l.trim() !== '')) await studio.db.prepare(statement).run();
  };

  it('writes SQL with PBKDF2 hashes only, whose passwords sign in, and resets a password on a second run', async () => {
    const first = await seedSql(
      [
        { username: 'judge-x', role: 'judge' },
        { username: 'boss-x', role: 'owner' },
      ],
      { capUsd: 3 },
    );
    for (const s of first.seeds) expect(first.sql).not.toContain(s.password);
    expect(first.sql).toContain('pbkdf2-sha256$100000$');
    await apply(first.sql);
    const judge = first.seeds[0] as { username: string; password: string };
    const client = new Client(studio);
    expect((await client.login(judge.username, judge.password)).status).toBe(200);
    const me = (await (await client.request('GET', '/api/auth/me')).json()) as { user: { role: string } };
    expect(me.user.role).toBe('judge');
    const row = await studio.db.prepare("SELECT cap_micros FROM users WHERE username = 'judge-x'").first();
    expect(row).toEqual({ cap_micros: 3_000_000 });

    const second = await seedSql([{ username: 'judge-x', role: 'judge' }]);
    await new Promise((r) => setTimeout(r, 5));
    await apply(second.sql);
    expect((await client.request('GET', '/api/auth/me')).status).toBe(401);
    expect((await new Client(studio).login('judge-x', judge.password)).status).toBe(401);
    expect((await new Client(studio).login('judge-x', second.seeds[0]?.password ?? '')).status).toBe(200);
  });

  it('refuses usernames the login would never accept', async () => {
    await expect(seedSql([{ username: "Robert'); DROP TABLE users;--", role: 'judge' }])).rejects.toThrow(
      /not a valid username/,
    );
  });
});
