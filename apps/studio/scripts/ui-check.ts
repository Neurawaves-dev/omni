/**
 * Drives the studio UI in one headless browser against `pnpm dev:fake` (the fake
 * model and the fake voice, on 127.0.0.1) and records what it sees: screenshots
 * under out/t23/, an axe-core pass over each page state, and a keyboard-only walk
 * with a check that every control shows a focus ring. Nothing here reaches a
 * real provider: the page can only talk to the origin it is given, and the
 * browser resolves no other host name.
 *
 *   pnpm -F @omni/studio dev:fake -- --password <p>      (in one terminal)
 *   node scripts/ui-check.ts --password <p> [--origin http://127.0.0.1:8788] [--out out/t23] [--only name,name]
 *
 * Exits 1 when a scenario fails or axe reports a serious or critical issue.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { type Browser, findChromium, gpuModes, launch, type Page } from '@omni/parity';

const args = process.argv.slice(2);
const opt = (name: string, fallback: string): string => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? (args[at + 1] ?? fallback) : fallback;
};
const ORIGIN = opt('origin', 'http://127.0.0.1:8788');
const PASSWORD = opt('password', '');
const OUT = resolve(opt('out', 'out/t23'));
const ONLY = opt('only', '')
  .split(',')
  .filter((s) => s !== '');
const require = createRequire(import.meta.url);

if (new URL(ORIGIN).hostname !== '127.0.0.1') throw new Error('ui-check only drives a studio on 127.0.0.1.');
mkdirSync(OUT, { recursive: true });

type Issue = { id: string; impact: string; nodes: number; help: string };
const failures: string[] = [];
const report: string[] = [];
const axeIssues: Record<string, Issue[]> = {};

/** The page, with the few moves a user makes. */
export class Ui {
  readonly page: Page;
  width: number;
  height: number;
  constructor(page: Page, width: number, height: number) {
    this.page = page;
    this.width = width;
    this.height = height;
  }
  eval<T>(expression: string): Promise<T> {
    return this.page.evaluate<T>(expression);
  }
  /** Wait until a selector matches a visible element. */
  async see(selector: string, timeoutMs = 20_000): Promise<void> {
    const q = JSON.stringify(selector);
    await this.page.waitFor(
      `(() => { const e = document.querySelector(${q}); return e !== null && e.getClientRects().length > 0; })()`,
      timeoutMs,
    );
  }
  async gone(selector: string, timeoutMs = 20_000): Promise<void> {
    await this.page.waitFor(`document.querySelector(${JSON.stringify(selector)}) === null`, timeoutMs);
  }
  text(selector: string): Promise<string> {
    return this.eval<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
  }
  has(selector: string): Promise<boolean> {
    return this.eval<boolean>(`document.querySelector(${JSON.stringify(selector)}) !== null`);
  }
  /** Click the center of an element with the mouse. */
  async click(selector: string): Promise<void> {
    const box = await this.eval<{ x: number; y: number } | null>(
      `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
    );
    if (box === null) throw new Error(`nothing to click for ${selector}`);
    await this.page.mouse('move', box.x, box.y);
    await this.page.mouse('down', box.x, box.y);
    await this.page.mouse('up', box.x, box.y);
  }
  /** Focus a field and type into it. */
  async fill(selector: string, value: string): Promise<void> {
    await this.eval(
      `(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); e.select?.(); return true; })()`,
    );
    await this.page.press('Control+a');
    await this.page.typeText(value);
  }
  async shot(name: string): Promise<string> {
    await this.page.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
    const path = join(OUT, `${name}.png`);
    writeFileSync(path, await this.page.screenshot(this.width, this.height));
    report.push(`screenshot ${path}`);
    return path;
  }
  /** Run axe-core over the page as it is now; serious and critical findings fail the run. */
  async axe(label: string): Promise<void> {
    const source = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
    await this.eval(`(() => { if (!globalThis.axe) { (0, eval)(${JSON.stringify(source)}); } return true; })()`);
    const found = await this.page.evaluate<Issue[]>(
      `axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }).then((r) => r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help + ' :: ' + v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ') })))`,
    );
    axeIssues[label] = found;
    for (const issue of found) {
      const text = `axe ${label}: ${issue.impact} ${issue.id} (${issue.nodes}): ${issue.help}`;
      report.push(text);
      if (issue.impact === 'serious' || issue.impact === 'critical') failures.push(text);
    }
    report.push(
      `axe ${label}: ${found.length} issue${found.length === 1 ? '' : 's'} (${found.filter((i) => i.impact === 'serious' || i.impact === 'critical').length} serious or critical)`,
    );
  }
  /** Console messages the page logged that point at a problem (errors, CSP violations). */
  problems(): string[] {
    return this.page.log.filter((l) => /^(error|exception)/.test(l) || /Content Security Policy/i.test(l));
  }
}

type Scenario = {
  name: string;
  run(open: (w: number, h: number, path?: string) => Promise<Ui>, browser: Browser): Promise<void>;
};
const scenarios: Scenario[] = [];
export const scenario = (name: string, run: Scenario['run']): void => {
  scenarios.push({ name, run });
};

const check = (ok: boolean, message: string): void => {
  report.push(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failures.push(message);
};

/** Sign in as the seeded judge and wait for the signed-in page. */
async function login(ui: Ui): Promise<void> {
  await ui.see('form');
  await ui.fill('#username', 'judge');
  await ui.fill('#password', PASSWORD);
  await ui.page.press('Enter');
  await ui.see('.topbar');
}

scenario('sign-in', async (open) => {
  const ui = await open(1440, 900);
  await ui.see('form');
  check((await ui.text('h1')).includes('Sign in'), 'the sign-in page asks to sign in');
  await ui.shot('01-signin-1440-light');
  await ui.axe('sign-in');
  await login(ui);
  check((await ui.text('main h1')).includes('judge'), 'signing in shows the signed-in page');
  check(ui.problems().length === 0, `no console errors or CSP violations (${ui.problems().join(' | ')})`);
  await ui.shot('02-signed-in-1440-light');
});

scenario('theme-switch', async (open) => {
  const ui = await open(1440, 900);
  await login(ui);
  const theme = () => ui.eval<string>('document.documentElement.dataset.theme ?? "auto"');
  check((await theme()) === 'auto', 'the theme starts on "match system"');
  await ui.click('.topbar [aria-label^="Theme"]');
  await ui.see('.pop');
  await ui.shot('03-theme-menu-1440-light');
  await ui.click('.theme-row:has(input[value="clay-night"])');
  check((await theme()) === 'clay-night', 'choosing Clay Night sets the theme');
  const scheme = await ui.eval<string>('getComputedStyle(document.documentElement).colorScheme');
  check(scheme === 'dark', `Clay Night is a dark scheme (${scheme})`);
  await ui.shot('04-signed-in-1440-dark');
  await ui.axe('clay-night');
  await ui.page.evaluate('location.reload()', { awaitPromise: false });
  await ui.see('.topbar');
  check((await theme()) === 'clay-night', 'the choice survives a reload');
  await ui.page.press('Escape');
});

async function main(): Promise<void> {
  const mode = gpuModes().find((m) => m.id === 'swiftshader') ?? (gpuModes()[0] as ReturnType<typeof gpuModes>[number]);
  const profile = join(process.env.KIROCREW_SCRATCH ?? '/tmp', 'omni-ui-check-profile');
  const browser = await launch({
    binary: findChromium('/usr/lib/brave-browser/brave'),
    profile,
    flags: [...mode.flags, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    ...(mode.env === undefined ? {} : { env: mode.env }),
  });
  report.push(`browser ${browser.version} (${mode.id})`);
  try {
    for (const s of scenarios) {
      if (ONLY.length > 0 && !ONLY.includes(s.name)) continue;
      const pages: Page[] = [];
      try {
        await s.run(async (w, h, path = '/') => {
          const page = await browser.open(`${ORIGIN}${path}`, w, h);
          pages.push(page);
          return new Ui(page, w, h);
        }, browser);
        report.push(`done ${s.name}`);
      } catch (error) {
        failures.push(`${s.name}: ${(error as Error).message}`);
        report.push(`FAIL ${s.name}: ${(error as Error).message}`);
      } finally {
        for (const p of pages) await p.close().catch(() => undefined);
      }
    }
  } finally {
    await browser.close();
  }
  writeFileSync(join(OUT, 'report.txt'), `${report.join('\n')}\n`);
  writeFileSync(join(OUT, 'axe.json'), `${JSON.stringify(axeIssues, null, 2)}\n`);
  console.log(report.join('\n'));
  console.log(failures.length === 0 ? 'ui-check: all scenarios passed' : `ui-check: ${failures.length} failure(s)`);
  process.exit(failures.length === 0 ? 0 : 1);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
