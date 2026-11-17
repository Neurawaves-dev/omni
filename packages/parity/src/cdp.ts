/**
 * A minimal Chrome DevTools Protocol client for one headless Chromium at a
 * time: launch with a private profile, open pages, evaluate code, move bytes
 * out of a page, take screenshots, close. Node's own WebSocket, no
 * dependencies. The debugging port binds to 127.0.0.1, and every host name
 * except 127.0.0.1 fails to resolve, so pages load nothing from the network.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };
type Waiter = { method: string; sessionId?: string; resolve: (p: unknown) => void };

/** Flags for a quiet, offline, reproducible headless browser. */
export const BASE_FLAGS: readonly string[] = [
  '--headless=new',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-component-update',
  '--disable-background-networking',
  '--disable-sync',
  '--disable-default-apps',
  '--disable-domain-reliability',
  '--no-pings',
  '--password-store=basic',
  '--use-mock-keychain',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  '--font-render-hinting=none',
  '--disable-lcd-text',
  '--force-device-scale-factor=1',
  '--hide-scrollbars',
  '--mute-audio',
  '--autoplay-policy=no-user-gesture-required',
];

/** No GPU: Chromium rasterizes pages on the CPU (T3's Arabic parity). */
export const NO_GPU_FLAGS: readonly string[] = ['--disable-gpu'];

/**
 * WebGL2 on the machine's GPU through ANGLE's OpenGL ES backend, which
 * headless Chromium on Linux can use without a display.
 */
export const GPU_FLAGS: readonly string[] = [
  '--use-angle=gl-egl',
  '--ignore-gpu-blocklist',
  '--enable-gpu-rasterization',
];

/** WebGL2 on SwiftShader, Chromium's CPU implementation of the GPU, for machines without one. */
export const SWIFTSHADER_FLAGS: readonly string[] = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

export type LaunchOptions = {
  /** The Chromium binary. */
  binary: string;
  /** A private profile directory, wiped before launch and after close. */
  profile: string;
  /** Flags after BASE_FLAGS. */
  flags?: readonly string[];
  /**
   * Chromium's sandbox needs a setuid helper or user namespaces. "auto" tries
   * with the sandbox and retries with --no-sandbox; the pages are generated
   * locally and load nothing from the network. Default "auto".
   */
  sandbox?: 'auto' | 'on' | 'off';
  /** Written to the profile's Default/Preferences before launch. Default: NO_FARBLING. */
  preferences?: Record<string, unknown>;
  /** Extra environment variables for the browser process. */
  env?: Record<string, string>;
};

/**
 * Brave adds noise to canvas and Web Audio readback ("farbling") unless
 * fingerprinting protection is allowed for the site; parity checks need the
 * real bytes. Other Chromium builds ignore the setting.
 */
export const NO_FARBLING: Record<string, unknown> = {
  profile: { default_content_setting_values: { fingerprintingV2: 1 } },
};

export type EvaluateOptions = { awaitPromise?: boolean; timeoutMs?: number };

export type Page = {
  readonly targetId: string;
  /** Messages the page logged (console calls and uncaught exceptions), oldest first. */
  readonly log: string[];
  /** Evaluate an expression and return its value, which must be JSON. Throws the page's exception. */
  evaluate<T = unknown>(expression: string, options?: EvaluateOptions): Promise<T>;
  /** Evaluate an expression that gives a Uint8Array or ArrayBuffer, and copy its bytes out in chunks. */
  bytes(expression: string, options?: EvaluateOptions): Promise<Uint8Array>;
  /** Wait until an expression is truthy, polling every 50 ms. */
  waitFor(expression: string, timeoutMs?: number): Promise<void>;
  /** A PNG of the viewport. */
  screenshot(width: number, height: number): Promise<Uint8Array>;
  /** Press and release a key like a user: "Tab", "Shift+Tab", "Enter", "Space", "Escape", "ArrowDown", or one character. */
  press(key: string): Promise<void>;
  /** Insert text where the focus is, as typing would. */
  typeText(text: string): Promise<void>;
  /** A left-button mouse event at a point of the viewport (a press and a release make a click or a hold). */
  mouse(type: 'move' | 'down' | 'up', x: number, y: number): Promise<void>;
  /** Emulate media features, for example { "prefers-color-scheme": "dark", "prefers-reduced-motion": "reduce" }. */
  emulateMedia(features: Record<string, string>): Promise<void>;
  close(): Promise<void>;
};

export type Browser = {
  /** The product string, for example "Chrome/156.0.8078.48". */
  readonly version: string;
  /** "default" when Chromium's sandbox worked, "--no-sandbox" otherwise. */
  readonly sandbox: 'default' | '--no-sandbox';
  readonly flags: readonly string[];
  /** Open a page at a viewport size and wait for its load event. */
  open(url: string, width: number, height: number): Promise<Page>;
  /** Open a page, wait for load and fonts, return the fonts' status and a PNG, and close the page. */
  capture(url: string, width: number, height: number): Promise<{ fonts: string; png: Uint8Array }>;
  close(): Promise<void>;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const MODIFIERS: Record<string, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
const KEYS: Record<string, { code: string; vk: number; text?: string }> = {
  Tab: { code: 'Tab', vk: 9 },
  Enter: { code: 'Enter', vk: 13, text: '\r' },
  Space: { code: 'Space', vk: 32, text: ' ' },
  Escape: { code: 'Escape', vk: 27 },
  ArrowLeft: { code: 'ArrowLeft', vk: 37 },
  ArrowUp: { code: 'ArrowUp', vk: 38 },
  ArrowRight: { code: 'ArrowRight', vk: 39 },
  ArrowDown: { code: 'ArrowDown', vk: 40 },
  Home: { code: 'Home', vk: 36 },
  End: { code: 'End', vk: 35 },
};

/** Bytes per chunk when copying out of a page (as base64, about 5.3 MB per message). */
const CHUNK = 4 * 1024 * 1024;

/** Launch one browser. Callers must close() it; only one should run at a time on this machine. */
export async function launch(options: LaunchOptions): Promise<Browser> {
  const sandbox = options.sandbox ?? 'auto';
  if (sandbox === 'off') return start(options, true);
  try {
    return await start(options, false);
  } catch (error) {
    if (sandbox === 'on') throw error;
    return start(options, true);
  }
}

async function start(options: LaunchOptions, noSandbox: boolean): Promise<Browser> {
  const { binary, profile } = options;
  rmSync(profile, { recursive: true, force: true });
  mkdirSync(join(profile, 'Default'), { recursive: true });
  writeFileSync(join(profile, 'Default', 'Preferences'), JSON.stringify(options.preferences ?? NO_FARBLING));
  const flags = [...BASE_FLAGS, ...(options.flags ?? []), ...(noSandbox ? ['--no-sandbox'] : [])];
  const proc: ChildProcess = spawn(
    binary,
    [
      ...flags,
      `--user-data-dir=${profile}`,
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore'], env: { ...process.env, ...options.env } },
  );
  const portFile = join(profile, 'DevToolsActivePort');
  let exited = false;
  proc.on('exit', () => {
    exited = true;
  });
  const kill = async () => {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
    for (let i = 0; i < 50 && proc.exitCode === null && proc.signalCode === null; i++) await sleep(20);
    rmSync(profile, { recursive: true, force: true });
  };
  for (let i = 0; i < 300 && !existsSync(portFile) && !exited; i++) await sleep(100);
  if (!existsSync(portFile)) {
    await kill();
    throw new Error(
      exited ? 'the browser exited before opening its DevTools port' : 'the browser did not open its DevTools port',
    );
  }
  await sleep(100);
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  try {
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('could not connect to the DevTools port'));
    });
  } catch (error) {
    await kill();
    throw error;
  }
  let id = 0;
  const pending = new Map<number, Pending>();
  const waiters: Waiter[] = [];
  const logs = new Map<string, string[]>();
  ws.onmessage = (event) => {
    const msg = JSON.parse(String(event.data)) as {
      id?: number;
      result?: unknown;
      error?: { message: string };
      method?: string;
      params?: Record<string, unknown>;
      sessionId?: string;
    };
    if (msg.id !== undefined) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p?.reject(new Error(msg.error.message));
      else p?.resolve(msg.result);
      return;
    }
    const log = msg.sessionId === undefined ? undefined : logs.get(msg.sessionId);
    if (log !== undefined && msg.method === 'Runtime.consoleAPICalled') {
      const args = (msg.params?.args ?? []) as { value?: unknown; description?: string }[];
      log.push(`${String(msg.params?.type)}: ${args.map((a) => a.description ?? String(a.value)).join(' ')}`);
    } else if (log !== undefined && msg.method === 'Runtime.exceptionThrown') {
      const details = msg.params?.exceptionDetails as { exception?: { description?: string }; text?: string };
      log.push(`exception: ${details.exception?.description ?? details.text}`);
    }
    for (let i = waiters.length - 1; i >= 0; i--) {
      const w = waiters[i];
      if (w !== undefined && w.method === msg.method && (w.sessionId === undefined || w.sessionId === msg.sessionId)) {
        waiters.splice(i, 1);
        w.resolve(msg.params);
      }
    }
  };
  ws.onclose = () => {
    for (const p of pending.values()) p.reject(new Error('the DevTools connection closed'));
    pending.clear();
  };
  const send = (method: string, params: object = {}, sessionId?: string): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params, ...(sessionId === undefined ? {} : { sessionId }) }));
    });
  const once = (method: string, sessionId?: string): Promise<unknown> =>
    new Promise((resolve) => waiters.push({ method, resolve, ...(sessionId === undefined ? {} : { sessionId }) }));
  const version = ((await send('Browser.getVersion')) as { product: string }).product;

  async function open(url: string, width: number, height: number): Promise<Page> {
    const { targetId } = (await send('Target.createTarget', { url: 'about:blank' })) as { targetId: string };
    const { sessionId } = (await send('Target.attachToTarget', { targetId, flatten: true })) as { sessionId: string };
    const log: string[] = [];
    logs.set(sessionId, log);
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
    await send('Runtime.enable', {}, sessionId);
    await send('Page.enable', {}, sessionId);
    const loaded = once('Page.loadEventFired', sessionId);
    const nav = (await send('Page.navigate', { url }, sessionId)) as { errorText?: string };
    if (nav.errorText !== undefined) throw new Error(`could not open ${url}: ${nav.errorText}`);
    await loaded;
    const evaluate = async <T>(expression: string, opts: EvaluateOptions = {}): Promise<T> => {
      const call = send(
        'Runtime.evaluate',
        { expression, awaitPromise: opts.awaitPromise ?? true, returnByValue: true },
        sessionId,
      ) as Promise<{
        result: { value?: unknown };
        exceptionDetails?: { exception?: { description?: string }; text: string };
      }>;
      const timeout = opts.timeoutMs ?? 600_000;
      let timer: NodeJS.Timeout | undefined;
      const result = await Promise.race([
        call,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`evaluation timed out after ${timeout} ms: ${expression}`)),
            timeout,
          );
        }),
      ]).finally(() => clearTimeout(timer));
      if (result.exceptionDetails !== undefined) {
        const d = result.exceptionDetails;
        throw new Error(`page error: ${d.exception?.description ?? d.text}`);
      }
      return result.result.value as T;
    };
    return {
      targetId,
      log,
      evaluate,
      async bytes(expression, opts = {}) {
        const length = await evaluate<number>(
          `(async () => { const v = await (${expression}); const b = v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength); globalThis.__omniTransfer = b; return b.byteLength; })()`,
          opts,
        );
        const out = new Uint8Array(length);
        for (let at = 0; at < length; at += CHUNK) {
          const b64 = await evaluate<string>(
            `(() => { const b = globalThis.__omniTransfer.subarray(${at}, ${Math.min(length, at + CHUNK)}); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return btoa(s); })()`,
            { awaitPromise: false },
          );
          out.set(Buffer.from(b64, 'base64'), at);
        }
        await evaluate('delete globalThis.__omniTransfer', { awaitPromise: false });
        return out;
      },
      async waitFor(expression, timeoutMs = 60_000) {
        for (let waited = 0; waited < timeoutMs; waited += 50) {
          if (await evaluate<boolean>(`Boolean(${expression})`, { awaitPromise: true })) return;
          await sleep(50);
        }
        throw new Error(`timed out waiting for ${expression}`);
      },
      async screenshot(w, h) {
        // The clip is in page coordinates, so a scrolled page needs the viewport's own position.
        const metrics = (await send('Page.getLayoutMetrics', {}, sessionId)) as {
          cssVisualViewport?: { pageX: number; pageY: number };
        };
        const at = metrics.cssVisualViewport ?? { pageX: 0, pageY: 0 };
        const shot = (await send(
          'Page.captureScreenshot',
          {
            format: 'png',
            clip: { x: at.pageX, y: at.pageY, width: w, height: h, scale: 1 },
            captureBeyondViewport: false,
          },
          sessionId,
        )) as { data: string };
        return new Uint8Array(Buffer.from(shot.data, 'base64'));
      },
      async press(key) {
        const parts = key.split('+');
        const name = parts.pop() as string;
        const modifiers = parts.reduce((m, p) => m | (MODIFIERS[p] ?? 0), 0);
        const named = KEYS[name];
        const text = named?.text ?? (name.length === 1 ? name : undefined);
        const base = {
          key: name === 'Space' ? ' ' : name,
          code: named?.code ?? '',
          windowsVirtualKeyCode: named?.vk ?? 0,
          modifiers,
        };
        await send(
          'Input.dispatchKeyEvent',
          { type: text === undefined ? 'rawKeyDown' : 'keyDown', ...base, ...(text === undefined ? {} : { text }) },
          sessionId,
        );
        await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, sessionId);
      },
      async typeText(text) {
        await send('Input.insertText', { text }, sessionId);
      },
      async mouse(type, x, y) {
        const kind = { move: 'mouseMoved', down: 'mousePressed', up: 'mouseReleased' }[type];
        await send(
          'Input.dispatchMouseEvent',
          { type: kind, x, y, button: type === 'move' ? 'none' : 'left', clickCount: type === 'move' ? 0 : 1 },
          sessionId,
        );
      },
      async emulateMedia(features) {
        await send(
          'Emulation.setEmulatedMedia',
          { features: Object.entries(features).map(([name, value]) => ({ name, value })) },
          sessionId,
        );
      },
      async close() {
        logs.delete(sessionId);
        await send('Target.closeTarget', { targetId });
      },
    };
  }

  return {
    version,
    sandbox: noSandbox ? '--no-sandbox' : 'default',
    flags,
    open,
    async capture(url, width, height) {
      const page = await open(url, width, height);
      try {
        const fonts = await page.evaluate<string>(
          'document.fonts.ready.then(() => [...document.fonts].map((f) => f.family + ":" + f.status).join(","))',
        );
        // Two animation frames, so the fonts are painted.
        await page.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
        return { fonts, png: await page.screenshot(width, height) };
      } finally {
        await page.close();
      }
    },
    async close() {
      try {
        await send('Browser.close');
      } catch {
        // The browser may close the socket before it answers.
      }
      ws.close();
      for (let i = 0; i < 50 && proc.exitCode === null && proc.signalCode === null; i++) await sleep(100);
      await kill();
    },
  };
}
