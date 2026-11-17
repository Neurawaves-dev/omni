/**
 * The moves a person makes in the studio, on one headless browser started with `@omni/parity`'s `launch`: look, click,
 * type, press keys, take a frame. The browser resolves only 127.0.0.1 (and, for a hosted lesson, the call room's own
 * domain), so a capture cannot reach anything else. Run one browser at a time on this machine.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Browser, findChromium, gpuModes, launch, type Page } from '@omni/parity';

export const ORIGIN = process.env.DEMO_STUDIO_ORIGIN ?? 'http://127.0.0.1:8788';
if (new URL(ORIGIN).hostname !== '127.0.0.1') throw new Error('The demo captures only a studio on 127.0.0.1.');

/** The size of every captured frame: the footage is shown 1:1 inside the 1920x1080 scenes. */
export const FRAME = { width: 1280, height: 800 } as const;

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export type LaunchPlan = {
  /** Extra host patterns the browser may resolve (the hosted call's room). */
  rooms?: readonly string[];
  profile: string;
};

/** One headless browser with a fake microphone (a beep) the page may use without asking. */
export async function openBrowser(plan: LaunchPlan): Promise<Browser> {
  const mode = gpuModes().find((m) => m.id === 'swiftshader') ?? (gpuModes()[0] as ReturnType<typeof gpuModes>[number]);
  const rooms = plan.rooms ?? [];
  return launch({
    binary: findChromium('/usr/lib/brave-browser/brave'),
    profile: plan.profile,
    flags: [
      ...mode.flags,
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      ...(rooms.length === 0
        ? []
        : [`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, ${rooms.map((r) => `EXCLUDE ${r}`).join(', ')}`]),
    ],
    ...(mode.env === undefined ? {} : { env: mode.env }),
  });
}

/** A page with the few moves a user makes. */
export class Driver {
  readonly page: Page;
  constructor(page: Page) {
    this.page = page;
  }
  eval<T>(expression: string): Promise<T> {
    return this.page.evaluate<T>(expression);
  }
  async see(selector: string, timeoutMs = 20_000): Promise<void> {
    const q = JSON.stringify(selector);
    await this.page.waitFor(
      `(() => { const e = document.querySelector(${q}); return e !== null && e.getClientRects().length > 0; })()`,
      timeoutMs,
    );
  }
  has(selector: string): Promise<boolean> {
    return this.eval<boolean>(`document.querySelector(${JSON.stringify(selector)}) !== null`);
  }
  text(selector: string): Promise<string> {
    return this.eval<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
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
  async fill(selector: string, value: string): Promise<void> {
    await this.eval(
      `(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); e.select?.(); return true; })()`,
    );
    await this.page.press('Control+a');
    await this.page.typeText(value);
  }
  /** Choose from a select as a person does. */
  async choose(id: string, value: string): Promise<void> {
    await this.eval(
      `(() => { const s = document.querySelector(${JSON.stringify(`#${id}`)}); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
    );
  }
  /** Two animation frames, so what was just changed is on screen. */
  settle(): Promise<unknown> {
    return this.page.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
  }
}

/** Sign in as the seeded judge (the password comes from the environment, never from a file in the repo). */
export async function signIn(d: Driver, password: string): Promise<void> {
  await d.see('#username, .topbar');
  if (await d.has('.topbar')) return;
  await d.fill('#username', 'judge');
  await d.fill('#password', password);
  await d.page.press('Enter');
  await d.see('.topbar');
}

export type Frame = {
  /** File name inside the clip folder. */
  file: string;
  /** Seconds since the clip started, from the capture's own timer (capture code only, never frame code). */
  at: number;
};

/** Writes numbered PNG frames of a clip with the time each was taken. */
export class Clip {
  readonly dir: string;
  readonly frames: Frame[] = [];
  readonly notes: Record<string, unknown> = {};
  #started = 0;
  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
  }
  start(): void {
    this.#started = performance.now();
  }
  /** Seconds since `start()`. */
  now(): number {
    return (performance.now() - this.#started) / 1000;
  }
  /** Take one frame of the page now. */
  async shot(d: Driver, label?: string): Promise<Frame> {
    const at = this.now();
    const png = await d.page.screenshot(FRAME.width, FRAME.height);
    const file = `${String(this.frames.length).padStart(4, '0')}${label === undefined ? '' : `-${label}`}.png`;
    writeFileSync(join(this.dir, file), png);
    const frame = { file, at: Math.round(at * 1000) / 1000 };
    this.frames.push(frame);
    return frame;
  }
  save(): void {
    writeFileSync(
      join(this.dir, 'frames.json'),
      `${JSON.stringify({ ...this.notes, frames: this.frames }, null, 1)}\n`,
    );
  }
}
