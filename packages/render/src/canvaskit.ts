/**
 * Loads CanvasKit in Node: the "full" canvaskit-wasm build, which includes
 * Paragraph (HarfBuzz and ICU, for @omni/text) and Skottie (for Lottie in
 * @omni/vector). One instance per thread: worker threads each load their own.
 */
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { CanvasKit } from 'canvaskit-wasm';
import { renderError } from './errors.ts';

export type { CanvasKit } from 'canvaskit-wasm';

/** Which CanvasKit build was loaded, and what it cost. */
export type CanvasKitInfo = {
  /** canvaskit-wasm package version. */
  version: string;
  build: 'full';
  wasmPath: string;
  wasmBytes: number;
  /** Time to read, compile and initialize the WASM module, in milliseconds. */
  loadMs: number;
  /** Feature checks: Paragraph, Skottie and runtime effects are present. */
  features: { paragraph: boolean; skottie: boolean; runtimeEffect: boolean };
};

type Init = (options: { locateFile: (file: string) => string }) => Promise<CanvasKit>;

const require = createRequire(import.meta.url);
let loading: Promise<CanvasKit> | undefined;
let loaded: CanvasKit | undefined;
let info: CanvasKitInfo | undefined;

/** The CanvasKit instance of this thread, loaded on first use. */
export function loadCanvasKit(): Promise<CanvasKit> {
  loading ??= load().catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

/**
 * This thread's CanvasKit instance once loadCanvasKit() has resolved, else
 * undefined. Lets synchronous code (text shaping during evaluation) use the
 * instance a renderer already loaded.
 */
export function loadedCanvasKit(): CanvasKit | undefined {
  return loaded;
}

/** Details of the loaded build, or undefined before loadCanvasKit() resolves. */
export function canvasKitInfo(): CanvasKitInfo | undefined {
  return info;
}

async function load(): Promise<CanvasKit> {
  let jsPath: string;
  let version: string;
  try {
    jsPath = require.resolve('canvaskit-wasm/full');
    version = (require('canvaskit-wasm/package.json') as { version: string }).version;
  } catch (cause) {
    throw renderError('OMNI_RENDER_CANVASKIT', 'canvaskit-wasm is not installed.', { cause });
  }
  const dir = dirname(jsPath);
  const wasmPath = join(dir, 'canvaskit.wasm');
  // Load timing is measurement, not frame code.
  const start = performance.now();
  let ck: CanvasKit;
  try {
    const init = require(jsPath) as Init;
    ck = await init({ locateFile: (file) => join(dir, file) });
  } catch (cause) {
    throw renderError('OMNI_RENDER_CANVASKIT', `CanvasKit failed to initialize: ${String(cause)}`, { cause });
  }
  const loadMs = performance.now() - start;
  const anyCk = ck as unknown as Record<string, unknown>;
  info = {
    version,
    build: 'full',
    wasmPath,
    wasmBytes: statSync(wasmPath).size,
    loadMs,
    features: {
      paragraph: typeof anyCk.ParagraphBuilder === 'function',
      skottie: typeof anyCk.MakeManagedAnimation === 'function',
      runtimeEffect: typeof anyCk.RuntimeEffect === 'function',
    },
  };
  loaded = ck;
  return ck;
}
