/**
 * Loads CanvasKit in a browser: the same "full" canvaskit-wasm build Node
 * uses (Paragraph and Skottie included), one instance per page or worker.
 * The page serves canvaskit.wasm itself and says where, once, before the
 * first load: `await loadCanvasKit({ wasmUrl })`. Later calls without
 * options (for example from @omni/text) get the same instance.
 */
import type { CanvasKit, CanvasKitInitOptions } from 'canvaskit-wasm';
// A CommonJS module: its exports are the init function, which also sits on `.default`.
import CanvasKitInit from 'canvaskit-wasm/full';
import { renderError } from '../errors.ts';

export type { CanvasKit } from 'canvaskit-wasm';

/** The canvaskit-wasm version this entry is built against (a Node test checks it against the installed package). */
export const CANVASKIT_VERSION = '0.42.0';

export type BrowserCanvasKitOptions = {
  /** URL of canvaskit.wasm from the full build (`canvaskit-wasm/bin/full/canvaskit.wasm`). */
  wasmUrl?: string | URL;
  /** Or a function from file name to URL, as emscripten's locateFile. */
  locateFile?: (file: string) => string;
};

export type BrowserCanvasKitInfo = {
  version: string;
  build: 'full';
  wasmUrl: string;
  /** Time to fetch, compile and initialize the WASM module, in milliseconds. */
  loadMs: number;
  features: { paragraph: boolean; skottie: boolean; runtimeEffect: boolean; webgl: boolean };
};

let loading: Promise<CanvasKit> | undefined;
let loaded: CanvasKit | undefined;
let info: BrowserCanvasKitInfo | undefined;

/** This page's CanvasKit instance, loaded on first use. The first call must say where canvaskit.wasm is. */
export function loadCanvasKit(options: BrowserCanvasKitOptions = {}): Promise<CanvasKit> {
  loading ??= load(options).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

/** The instance once loadCanvasKit() has resolved, else undefined (text shapes with it during evaluation). */
export function loadedCanvasKit(): CanvasKit | undefined {
  return loaded;
}

/** Details of the loaded build, or undefined before loadCanvasKit() resolves. */
export function canvasKitInfo(): BrowserCanvasKitInfo | undefined {
  return info;
}

async function load(options: BrowserCanvasKitOptions): Promise<CanvasKit> {
  let locateFile = options.locateFile;
  if (locateFile === undefined && options.wasmUrl !== undefined) {
    const url = String(options.wasmUrl);
    locateFile = (file) => (file.endsWith('.wasm') ? url : file);
  }
  if (locateFile === undefined) {
    throw renderError('OMNI_RENDER_CANVASKIT', 'The browser entry does not know where canvaskit.wasm is served.', {
      hint: 'Serve canvaskit-wasm/bin/full/canvaskit.wasm and call loadCanvasKit({ wasmUrl }) once before rendering.',
    });
  }
  // Load timing is measurement, not frame code.
  const start = performance.now();
  let ck: CanvasKit;
  try {
    ck = await CanvasKitInit.default({ locateFile } satisfies CanvasKitInitOptions);
  } catch (cause) {
    throw renderError('OMNI_RENDER_CANVASKIT', `CanvasKit failed to initialize: ${String(cause)}`, { cause });
  }
  const anyCk = ck as unknown as Record<string, unknown>;
  info = {
    version: CANVASKIT_VERSION,
    build: 'full',
    wasmUrl: locateFile('canvaskit.wasm'),
    loadMs: performance.now() - start,
    features: {
      paragraph: typeof anyCk.ParagraphBuilder === 'function',
      skottie: typeof anyCk.MakeManagedAnimation === 'function',
      runtimeEffect: typeof anyCk.RuntimeEffect === 'function',
      webgl: typeof anyCk.MakeWebGLContext === 'function',
    },
  };
  loaded = ck;
  return ck;
}
