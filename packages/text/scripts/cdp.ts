/**
 * A minimal Chrome DevTools Protocol client for one headless Chromium:
 * launch with a private profile, open a page, wait for its fonts, take a
 * screenshot, close. Node's own WebSocket and fetch, no dependencies. The
 * debugging port binds to 127.0.0.1. T5's parity harness can grow from this.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

export type Browser = {
  version: string;
  /** Open a page at a viewport size, wait for load and fonts, and return the fonts' status and a PNG. */
  capture(url: string, width: number, height: number): Promise<{ fonts: string; png: Uint8Array }>;
  close(): Promise<void>;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function launch(binary: string, profile: string, flags: readonly string[]): Promise<Browser> {
  rmSync(profile, { recursive: true, force: true });
  mkdirSync(profile, { recursive: true });
  const proc: ChildProcess = spawn(
    binary,
    [
      ...flags,
      `--user-data-dir=${profile}`,
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore'] },
  );
  const portFile = join(profile, 'DevToolsActivePort');
  let exited = false;
  proc.on('exit', () => {
    exited = true;
  });
  for (let i = 0; i < 300 && !existsSync(portFile) && !exited; i++) await sleep(100);
  if (!existsSync(portFile)) {
    proc.kill('SIGKILL');
    throw new Error(
      exited ? 'the browser exited before opening its DevTools port' : 'the browser did not open its DevTools port',
    );
  }
  await sleep(100);
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error('could not connect to the DevTools port'));
  });
  let id = 0;
  const pending = new Map<number, Pending>();
  const waiters: { method: string; sessionId?: string; resolve: (p: unknown) => void }[] = [];
  ws.onmessage = (event) => {
    const msg = JSON.parse(String(event.data)) as {
      id?: number;
      result?: unknown;
      error?: { message: string };
      method?: string;
      params?: unknown;
      sessionId?: string;
    };
    if (msg.id !== undefined) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p?.reject(new Error(msg.error.message));
      else p?.resolve(msg.result);
      return;
    }
    for (let i = waiters.length - 1; i >= 0; i--) {
      const w = waiters[i];
      if (w !== undefined && w.method === msg.method && (w.sessionId === undefined || w.sessionId === msg.sessionId)) {
        waiters.splice(i, 1);
        w.resolve(msg.params);
      }
    }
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
  return {
    version,
    async capture(url, width, height) {
      const { targetId } = (await send('Target.createTarget', { url: 'about:blank' })) as { targetId: string };
      const { sessionId } = (await send('Target.attachToTarget', { targetId, flatten: true })) as { sessionId: string };
      await send(
        'Emulation.setDeviceMetricsOverride',
        { width, height, deviceScaleFactor: 1, mobile: false },
        sessionId,
      );
      await send('Page.enable', {}, sessionId);
      const loaded = once('Page.loadEventFired', sessionId);
      await send('Page.navigate', { url }, sessionId);
      await loaded;
      const fonts = (await send(
        'Runtime.evaluate',
        {
          expression:
            'document.fonts.ready.then(() => [...document.fonts].map((f) => f.family + ":" + f.status).join(","))',
          awaitPromise: true,
          returnByValue: true,
        },
        sessionId,
      )) as { result: { value: string } };
      // Two animation frames, so the fonts are painted.
      await send(
        'Runtime.evaluate',
        { expression: 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))', awaitPromise: true },
        sessionId,
      );
      const shot = (await send(
        'Page.captureScreenshot',
        { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 }, captureBeyondViewport: false },
        sessionId,
      )) as { data: string };
      await send('Target.closeTarget', { targetId });
      return { fonts: fonts.result.value, png: new Uint8Array(Buffer.from(shot.data, 'base64')) };
    },
    async close() {
      try {
        await send('Browser.close');
      } catch {
        // The browser may close the socket before it answers.
      }
      ws.close();
      for (let i = 0; i < 50 && proc.exitCode === null && proc.signalCode === null; i++) await sleep(100);
      if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
    },
  };
}
