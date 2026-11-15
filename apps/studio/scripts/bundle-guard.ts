/**
 * The bundle guard (R22.3): builds the studio's browser entry and the Worker,
 * then fails if the browser bundle or the page holds a secret, the name of a
 * Worker secret, or a forbidden vendor name, or if the Worker bundle holds a
 * secret or a vendor name. CI runs it as `pnpm check:bundle`.
 * Usage: node scripts/bundle-guard.ts [--entry <browser entry>]
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Finding, type Rule, SECRET_RULES, scanText, vendorRules } from '../../../scripts/scan-patterns.ts';
import { SECRET_NAMES } from '../src/env.ts';
import { PAGE_CSS, PAGE_HTML } from '../src/ui/page.ts';
import { buildBrowser, buildWorker, STUDIO } from './build.ts';

const SECRET_NAME_RULE: Rule = {
  id: 'secret-name',
  pattern: new RegExp(`\\b(?:${SECRET_NAMES.join('|')})\\b`, 'g'),
  secret: false,
};

export type GuardResult = { findings: Finding[]; browserBytes: number; workerBytes: number };

export async function guardBundle(
  options: { entry?: string; env?: Record<string, string | undefined> } = {},
): Promise<GuardResult> {
  const vendors = vendorRules(options.env);
  const browser = await buildBrowser(options.entry);
  const dir = mkdtempSync(join(tmpdir(), 'omni-guard-'));
  let worker: string;
  try {
    const out = join(dir, 'worker.js');
    await buildWorker(join(STUDIO, 'src/index.ts'), out, browser);
    worker = readFileSync(out, 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const pageRules = [...SECRET_RULES, ...vendors, SECRET_NAME_RULE];
  const findings = [
    ...scanText(browser, 'browser bundle', pageRules),
    ...scanText(PAGE_HTML, 'page html', pageRules),
    ...scanText(PAGE_CSS, 'page css', pageRules),
    ...scanText(worker, 'worker bundle', [...SECRET_RULES, ...vendors]),
  ];
  return { findings, browserBytes: browser.length, workerBytes: worker.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const at = process.argv.indexOf('--entry');
  const entry = at > 0 ? process.argv[at + 1] : undefined;
  const { findings, browserBytes, workerBytes } = await guardBundle(entry === undefined ? {} : { entry });
  for (const f of findings) console.error(`${f.source}:${f.line}: ${f.rule}: ${f.excerpt}`);
  console.log(
    `bundle guard: browser ${browserBytes} B, worker ${workerBytes} B, ${findings.length} finding${findings.length === 1 ? '' : 's'}.`,
  );
  process.exit(findings.length === 0 ? 0 : 1);
}
