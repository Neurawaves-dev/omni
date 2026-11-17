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
/** Record a line of the report and print it at once, so a stuck run shows where it stopped. */
const say = (line: string): void => {
  report.push(line);
  console.log(line);
};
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
    say(`screenshot ${path}`);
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
      say(text);
      if (issue.impact === 'serious' || issue.impact === 'critical') failures.push(text);
    }
    say(
      `axe ${label}: ${found.length} issue${found.length === 1 ? '' : 's'} (${found.filter((i) => i.impact === 'serious' || i.impact === 'critical').length} serious or critical)`,
    );
  }
  /**
   * Walk the page with the Tab key, like a keyboard-only user. Every control must be reached (a radio group once,
   * through its checked member) and every focused control must show a ring of at least 2 px.
   */
  async keyboard(label: string, max = 80): Promise<void> {
    const total = await this.eval<number>(`(() => {
      document.activeElement?.blur?.(); window.scrollTo(0, 0);
      const all = [...document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])')]
        .filter((e) => !e.disabled && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[inert]'));
      const seen = new Set();
      all.forEach((e, i) => { e.dataset.k = e.type === 'radio' ? 'r:' + e.name : String(i); seen.add(e.dataset.k); });
      globalThis.__keys = [...seen];
      return seen.size;
    })()`);
    const reached = new Set<string>();
    const noRing: string[] = [];
    for (let i = 0; i < max; i++) {
      await this.page.press('Tab');
      const at = await this.eval<{ k: string; name: string; ring: boolean } | null>(`(() => {
        const e = document.activeElement;
        if (!e || e === document.body || !e.dataset.k) return null;
        const ring = (x) => { const s = getComputedStyle(x); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2; };
        const host = e.closest('label');
        return { k: e.dataset.k, name: (e.getAttribute('aria-label') || e.textContent || e.id || e.name || e.tagName).trim().slice(0, 40), ring: ring(e) || (host ? ring(host) : false) };
      })()`);
      if (at === null) continue;
      if (reached.has(at.k)) break;
      reached.add(at.k);
      if (!at.ring) noRing.push(at.name);
    }
    const missing = await this.eval<string[]>(
      `globalThis.__keys.filter((k) => !${JSON.stringify([...reached])}.includes(k))`,
    );
    check(missing.length === 0, `${label}: Tab reaches all ${total} controls (${missing.length} missed)`);
    check(noRing.length === 0, `${label}: every focused control shows a ring (${noRing.join(', ') || 'none without'})`);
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
  say(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failures.push(message);
};

/** Sign in as the seeded judge and wait for the signed-in page. */
async function login(ui: Ui): Promise<void> {
  await ui.see('form, .topbar');
  if (await ui.has('.topbar')) return;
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
  check((await ui.text('main h1')) === 'Live lessons', 'signing in opens the live page');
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

scenario('shell', async (open) => {
  const ui = await open(1440, 900, '/live');
  await login(ui);
  await ui.see('.nav');
  check((await ui.text('.nav [aria-current="page"]')).startsWith('Live'), 'the Live page is marked as current');
  const names = await ui.eval<string[]>(`[...document.querySelectorAll('.nav-link')].map((a) => a.textContent)`);
  check(
    names.join(',') === 'Live,StudioSoon,LibrarySoon,ThemesSoon',
    `the navigation lists the four pages (${names.join(',')})`,
  );
  await ui.shot('05-shell-live-1440-light');
  await ui.axe('shell-live');
  await ui.keyboard('shell 1440');
  await ui.click('.budget-chip');
  await ui.see('.budget-panel');
  await ui.shot('06-budget-panel-1440-light');
  await ui.page.press('Escape');
  await ui.click('.account-button');
  await ui.see('.account-panel');
  await ui.shot('07-account-menu-1440-light');
  await ui.page.press('Escape');
  await ui.click('.nav-link[href="/studio"]');
  await ui.see('.soon');
  check((await ui.text('h1')) === 'The studio canvas', 'the Studio link opens the next-page notice');
  check((await ui.eval<string>('location.pathname')) === '/studio', 'the address follows the page');
  await ui.shot('08-studio-soon-1440-light');
  await ui.axe('shell-soon');
  await ui.eval('history.back(), true');
  await ui.page.waitFor('location.pathname === "/live"');
  check(ui.problems().length === 0, `no console errors or CSP violations (${ui.problems().join(' | ')})`);
});

scenario('narrow', async (open) => {
  const ui = await open(375, 740, '/live');
  await login(ui);
  await ui.see('.nav');
  await ui.shot('09-shell-375-light');
  await ui.axe('shell-375');
  const overflow = await ui.eval<number>('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  check(overflow <= 0, `no sideways scroll at 375 px (${overflow} px over)`);
  await ui.keyboard('shell 375');
  await ui.click('[aria-label^="Theme"]');
  await ui.see('.pop');
  await ui.shot('10-theme-menu-375-light');
});

scenario('dark', async (open) => {
  const ui = await open(1440, 900, '/live');
  await ui.page.emulateMedia({ 'prefers-color-scheme': 'dark' });
  await ui.eval('localStorage.removeItem("omni.theme"), location.reload(), true').catch(() => undefined);
  await login(ui);
  await ui.see('.topbar');
  const scheme = await ui.eval<string>('getComputedStyle(document.documentElement).colorScheme');
  check(scheme === 'dark', 'with a dark system, "match system" draws Clay Night');
  await ui.shot('11-shell-live-1440-dark');
  await ui.axe('shell-dark');
  await ui.page.emulateMedia({ 'prefers-color-scheme': 'light' });
});

/** Leave the signed-in page by the account menu, as a user does. */
async function signOutIfNeeded(ui: Ui): Promise<void> {
  await ui.see('form, .topbar');
  if (!(await ui.has('.topbar'))) return;
  await ui.click('.account-button');
  await ui.click('.account-out');
  await ui.see('form');
}

/** Submit the sign-in form with these values and wait for the answer. */
async function attempt(ui: Ui, username: string, password: string): Promise<void> {
  await ui.fill('#username', username);
  await ui.fill('#password', password);
  await ui.page.press('Enter');
  await ui.page.waitFor(`document.querySelector('button[type=submit]')?.getAttribute('aria-busy') !== 'true'`);
}

scenario('sign-in-states', async (open) => {
  const ui = await open(1440, 900);
  await signOutIfNeeded(ui);
  check(
    (await ui.text('.notice')).includes('You are signed out') || !(await ui.has('.notice')),
    'signing out is acknowledged or silent',
  );
  await attempt(ui, 'judge', 'not-the-password');
  await ui.see('.notice[role="alert"]');
  check((await ui.text('.notice')).includes('That username or password is not right'), 'a wrong password is explained');
  check((await ui.eval<string>('document.activeElement?.id')) === 'username', 'the cursor returns to the username');
  check((await ui.eval<string>('document.querySelector("#password").value')) === '', 'the wrong password is cleared');
  await ui.shot('12-signin-wrong-1440-light');
  await ui.axe('signin-wrong');
  for (let i = 0; i < 6; i++) await attempt(ui, 'probe', `guess-${i}`);
  await ui.page.waitFor(`document.querySelector('.notice')?.textContent?.includes('Too many tries')`);
  const label = await ui.text('button[type=submit]');
  check(/^Try again in \d+:\d\d$/.test(label.trim()), `the pause shows a countdown on the button (${label.trim()})`);
  check(
    await ui.eval<boolean>('document.querySelector("button[type=submit]").disabled'),
    'the button waits for the pause to end',
  );
  await ui.shot('13-signin-paused-1440-light');
  await ui.axe('signin-paused');
  check(ui.problems().length === 0, `no console errors or CSP violations (${ui.problems().join(' | ')})`);
});

scenario('sign-in-narrow', async (open) => {
  const ui = await open(375, 740);
  await signOutIfNeeded(ui);
  await ui.page.emulateMedia({ 'prefers-color-scheme': 'dark' });
  await ui.eval('localStorage.removeItem("omni.theme"), true');
  await ui.page.evaluate('location.reload()', { awaitPromise: false });
  await ui.see('form');
  await ui.shot('14-signin-375-dark');
  await ui.axe('signin-375-dark');
  const overflow = await ui.eval<number>('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  check(overflow <= 0, `no sideways scroll at 375 px (${overflow} px over)`);
  await ui.keyboard('sign-in 375');
  await ui.page.emulateMedia({ 'prefers-color-scheme': 'light' });
});

scenario('session-ended', async (open) => {
  const first = await open(1440, 900, '/live');
  await login(first);
  await first.see('.nav');
  // The same account signs out in another tab: the cookie is shared, so the first tab's session is gone.
  const second = await open(1440, 900, '/live');
  await second.see('.topbar');
  await second.click('.account-button');
  await second.click('.account-out');
  await second.see('form');
  // A background tab cannot be captured, so the second tab goes away and the first is in front again.
  await second.page.close();
  // Back in the first tab (focus returns), the next call finds the session ended.
  await first.eval('dispatchEvent(new Event("focus")), true');
  await first.page.waitFor(`document.querySelector('.notice')?.textContent?.includes('Your session ended')`);
  check(await first.has('form'), 'an ended session returns the page to sign-in');
  await first.shot('15-signin-expired-1440-light');
  await first.axe('signin-expired');
  await login(first);
  check((await first.text('main h1')) === 'Live lessons', 'signing in again carries on');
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
  say(`browser ${browser.version} (${mode.id})`);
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
        say(`done ${s.name}`);
      } catch (error) {
        failures.push(`${s.name}: ${(error as Error).message}`);
        say(`FAIL ${s.name}: ${(error as Error).message}`);
      } finally {
        for (const p of pages) await p.close().catch(() => undefined);
      }
    }
  } finally {
    await browser.close();
  }
  writeFileSync(join(OUT, 'report.txt'), `${report.join('\n')}\n`);
  writeFileSync(join(OUT, 'axe.json'), `${JSON.stringify(axeIssues, null, 2)}\n`);
  console.log(failures.length === 0 ? 'ui-check: all scenarios passed' : `ui-check: ${failures.length} failure(s)`);
  process.exit(failures.length === 0 ? 0 : 1);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
