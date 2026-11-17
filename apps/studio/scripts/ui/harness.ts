/**
 * The harness behind scripts/ui-check.ts: a page with the moves a user makes (look, click, type, press keys, take
 * a screenshot, run axe-core, walk the page with Tab), the scenario registry, and the report. It only drives a studio
 * on 127.0.0.1, and the browser resolves no other host name, so nothing here can reach a real provider.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import type { Browser, Page } from '@omni/parity';

const args = process.argv.slice(2);
const opt = (name: string, fallback: string): string => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? (args[at + 1] ?? fallback) : fallback;
};
export const ORIGIN = opt('origin', 'http://127.0.0.1:8788');
export const PASSWORD = opt('password', '');
export const OUT = resolve(opt('out', 'out/t23'));
export const LOW = opt('low', 'low');
export const ONLY = opt('only', '')
  .split(',')
  .filter((s) => s !== '');
const require = createRequire(import.meta.url);

if (new URL(ORIGIN).hostname !== '127.0.0.1') throw new Error('ui-check only drives a studio on 127.0.0.1.');
mkdirSync(OUT, { recursive: true });

type Issue = { id: string; impact: string; nodes: number; help: string };
export const failures: string[] = [];
export const report: string[] = [];
/** Record a line of the report and print it at once, so a stuck run shows where it stopped. */
export const say = (line: string): void => {
  report.push(line);
  console.log(line);
};
export const axeIssues: Record<string, Issue[]> = {};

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
  /** A screenshot of the viewport: from the top of the page, or with `from` (a selector) scrolled to the top of it. */
  async shot(name: string, from?: string): Promise<string> {
    await this.eval(
      from === undefined
        ? 'window.scrollTo(0, 0), true'
        : `document.querySelector(${JSON.stringify(from)})?.scrollIntoView({ block: 'start' }), window.scrollBy(0, -80), true`,
    );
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
  /**
   * Console messages the page logged that point at a problem (errors, CSP violations). Skia's own note that a stroke
   * trim came out a hair past 1.0 ("Invalid args to trim()") is reported once as an engine warning: the frame still
   * draws, and clamping it belongs to @omni/render.
   */
  problems(): string[] {
    const bad = this.page.log.filter((l) => /^(error|exception)/.test(l) || /Content Security Policy/i.test(l));
    const noted = bad.filter((l) => /Invalid args to trim\(\)/.test(l));
    if (noted.length > 0 && !this.warned) {
      this.warned = true;
      say(
        `engine warning (not a failure): Skia logged ${noted.length}x "Invalid args to trim()", a stroke trim just past 1.0`,
      );
    }
    return bad.filter((l) => !noted.includes(l));
  }
  private warned = false;
}

export type Scenario = {
  name: string;
  run(open: (w: number, h: number, path?: string) => Promise<Ui>, browser: Browser): Promise<void>;
};
export const scenarios: Scenario[] = [];
export const scenario = (name: string, run: Scenario['run']): void => {
  scenarios.push({ name, run });
};

export const check = (ok: boolean, message: string): void => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failures.push(message);
};

/** Sign in as the seeded judge and wait for the signed-in page. */
export async function login(ui: Ui): Promise<void> {
  await ui.see('#username, .topbar');
  if (await ui.has('.topbar')) return;
  await ui.fill('#username', 'judge');
  await ui.fill('#password', PASSWORD);
  await ui.page.press('Enter');
  await ui.see('.topbar');
}

/** Leave the signed-in page by the account menu, as a user does. */
export async function signOutIfNeeded(ui: Ui): Promise<void> {
  await ui.see('#username, .topbar');
  if (!(await ui.has('.topbar'))) return;
  await ui.click('.account-button');
  await ui.click('.account-out');
  await ui.see('#username');
}

/** Submit the sign-in form with these values and wait for the answer. */
export async function attempt(ui: Ui, username: string, password: string): Promise<void> {
  await ui.fill('#username', username);
  await ui.fill('#password', password);
  await ui.page.press('Enter');
  await ui.page.waitFor(`document.querySelector('button[type=submit]')?.getAttribute('aria-busy') !== 'true'`);
}
