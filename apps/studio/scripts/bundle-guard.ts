/**
 * The bundle guard (R22.3): builds the studio's browser app (every file the
 * page loads: scripts, chunks, styles and the page itself) and the Worker,
 * then fails if a browser file holds a secret, the name of a Worker secret,
 * or a forbidden vendor name, or if the Worker bundle holds a secret or a
 * vendor name. It also holds the line on size: the files the page loads
 * first stay within 250 KB gzipped, with the hosted engine's LiveKit client
 * in a chunk of its own. CI runs it as `pnpm check:bundle`.
 * Usage: node scripts/bundle-guard.ts [--entry <browser entry>]
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { type Finding, type Rule, SECRET_RULES, scanText, vendorRules } from '../../../scripts/scan-patterns.ts';
import { SECRET_NAMES } from '../src/env.ts';
import { type BrowserFile, buildBrowser, buildWorker, STUDIO } from './build.ts';

const SECRET_NAME_RULE: Rule = {
  id: 'secret-name',
  pattern: new RegExp(`\\b(?:${SECRET_NAMES.join('|')})\\b`, 'g'),
  secret: false,
};

/** What the page may load before it shows anything, gzipped (T23). */
export const INITIAL_GZIP_BUDGET = 250 * 1024;

export type ChunkSize = { path: string; bytes: number; gzip: number };

export type GuardResult = {
  findings: Finding[];
  /** Bytes of every script and style the browser loads. */
  browserBytes: number;
  workerBytes: number;
  /** Every script chunk, with its size. */
  chunks: ChunkSize[];
  /** Gzipped bytes of the entry chunk and what it imports at once. */
  initialGzip: number;
};

const sourceOf = (f: BrowserFile): string =>
  f.path.endsWith('.js') ? 'browser bundle' : f.path.endsWith('.css') ? 'page css' : 'page html';

export async function guardBundle(
  options: { entry?: string; env?: Record<string, string | undefined> } = {},
): Promise<GuardResult> {
  const vendors = vendorRules(options.env);
  const browser = await buildBrowser(options.entry);
  const dir = mkdtempSync(join(tmpdir(), 'omni-guard-'));
  let worker: string;
  try {
    const out = join(dir, 'worker.js');
    await buildWorker(join(STUDIO, 'src/index.ts'), out);
    worker = readFileSync(out, 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const pageRules = [...SECRET_RULES, ...vendors, SECRET_NAME_RULE];
  const findings: Finding[] = [];
  const chunks: ChunkSize[] = [];
  let browserBytes = 0;
  for (const f of browser.files) {
    if (f.text === undefined) continue;
    findings.push(...scanText(f.text, sourceOf(f), pageRules));
    if (f.path.endsWith('.js') || f.path.endsWith('.css')) browserBytes += f.bytes.length;
    if (f.path.endsWith('.js')) chunks.push({ path: f.path, bytes: f.bytes.length, gzip: gzipSync(f.bytes).length });
  }
  findings.push(...scanText(worker, 'worker bundle', [...SECRET_RULES, ...vendors]));
  const initialGzip = browser.initial.reduce((sum, p) => sum + (chunks.find((c) => c.path === p)?.gzip ?? 0), 0);
  if (options.entry === undefined && initialGzip > INITIAL_GZIP_BUDGET) {
    findings.push({
      source: 'browser bundle',
      line: 0,
      rule: 'initial-size',
      excerpt: `the files the page loads first are ${initialGzip} B gzipped, over the ${INITIAL_GZIP_BUDGET} B budget`,
    });
  }
  return { findings, browserBytes, workerBytes: worker.length, chunks, initialGzip };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const at = process.argv.indexOf('--entry');
  const entry = at > 0 ? process.argv[at + 1] : undefined;
  const { findings, browserBytes, workerBytes, chunks, initialGzip } = await guardBundle(
    entry === undefined ? {} : { entry },
  );
  for (const f of findings) console.error(`${f.source}:${f.line}: ${f.rule}: ${f.excerpt}`);
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
  console.log(
    `bundle guard: browser ${browserBytes} B (initial ${kb(initialGzip)} gzipped; ${chunks
      .map((c) => `${c.path.replace(/^assets\//, '').replace(/-[A-Z0-9]{8}\.js$/, '')} ${kb(c.gzip)}`)
      .join(', ')}), worker ${workerBytes} B, ${findings.length} finding${findings.length === 1 ? '' : 's'}.`,
  );
  process.exit(findings.length === 0 ? 0 : 1);
}
