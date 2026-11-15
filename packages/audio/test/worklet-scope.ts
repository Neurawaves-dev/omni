/**
 * A deny-by-default AudioWorkletGlobalScope for tests.
 *
 * The worklet module is bundled the way a page loads it (one self-contained
 * file, "browser" export conditions) and evaluated in a fresh node:vm
 * context. That context keeps only the ECMAScript built-ins and gets what
 * Web Audio API 1.1 defines for the scope: registerProcessor, currentFrame,
 * currentTime and sampleRate (§1.32.3, The AudioWorkletGlobalScope
 * Interface) and the AudioWorkletProcessor class (§1.32.5, The
 * AudioWorkletProcessor Interface). https://www.w3.org/TR/webaudio-1.1/
 *
 * Everything else is absent: TextEncoder, TextDecoder, fetch, timers,
 * performance, crypto, console, structuredClone and the Node globals. Code
 * that reaches for one fails here as it would in a browser's worklet; T5
 * found the missing TextEncoder only in a real browser. Values crossing in
 * (processorOptions, render quanta) are copied into the scope's realm, as
 * structured cloning and the audio thread do.
 */
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { build, type Rolldown } from 'vite';
import type { MessagePortLike, ProcessorClass } from '../src/worklet/processor.ts';

/**
 * Global properties of ECMAScript itself: ECMA-262 §19 (value, function,
 * constructor and other properties of the global object), Annex B.2.1
 * (escape, unescape), ECMA-402 (Intl), and TC39 explicit resource management
 * (DisposableStack, AsyncDisposableStack, SuppressedError), which V8 ships.
 * WebAssembly and console exist in real worklet scopes ([Exposed=*]) but are
 * not ECMAScript, so they are left out until the processor needs them.
 */
export const ECMASCRIPT_GLOBALS: readonly string[] = [
  'globalThis',
  'Infinity',
  'NaN',
  'undefined',
  'eval',
  'isFinite',
  'isNaN',
  'parseFloat',
  'parseInt',
  'decodeURI',
  'decodeURIComponent',
  'encodeURI',
  'encodeURIComponent',
  'escape',
  'unescape',
  'AggregateError',
  'Array',
  'ArrayBuffer',
  'BigInt',
  'BigInt64Array',
  'BigUint64Array',
  'Boolean',
  'DataView',
  'Date',
  'Error',
  'EvalError',
  'FinalizationRegistry',
  'Float16Array',
  'Float32Array',
  'Float64Array',
  'Function',
  'Int8Array',
  'Int16Array',
  'Int32Array',
  'Iterator',
  'Map',
  'Number',
  'Object',
  'Promise',
  'Proxy',
  'RangeError',
  'ReferenceError',
  'RegExp',
  'Set',
  'SharedArrayBuffer',
  'String',
  'Symbol',
  'SyntaxError',
  'TypeError',
  'Uint8Array',
  'Uint8ClampedArray',
  'Uint16Array',
  'Uint32Array',
  'URIError',
  'WeakMap',
  'WeakRef',
  'WeakSet',
  'Atomics',
  'JSON',
  'Math',
  'Reflect',
  'Intl',
  'DisposableStack',
  'AsyncDisposableStack',
  'SuppressedError',
];

/** What an AudioWorkletGlobalScope adds to them (Web Audio API 1.1, §1.32.3 and §1.32.5). */
export const WORKLET_GLOBALS: readonly string[] = [
  'registerProcessor',
  'currentFrame',
  'currentTime',
  'sampleRate',
  'AudioWorkletProcessor',
];

const ENTRY = fileURLToPath(new URL('./worklet-entry.ts', import.meta.url));
const PACKAGE = fileURLToPath(new URL('..', import.meta.url));

/** Bundle the worklet module into one classic script, in memory. */
export async function bundleWorklet(): Promise<string> {
  const result = await build({
    configFile: false,
    envDir: false,
    root: PACKAGE,
    publicDir: false,
    logLevel: 'warn',
    mode: 'production',
    resolve: { conditions: ['browser', 'module', 'import', 'default'] },
    build: {
      write: false,
      target: 'esnext',
      minify: false,
      sourcemap: false,
      modulePreload: false,
      reportCompressedSize: false,
      copyPublicDir: false,
      rolldownOptions: { input: ENTRY, output: { format: 'iife', codeSplitting: false } },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rolldown.RolldownOutput[];
  const chunks = outputs.flatMap((o) => o.output).filter((c) => c.type === 'chunk');
  if (chunks.length !== 1 || chunks[0] === undefined) throw new Error(`expected one chunk, got ${chunks.length}`);
  return chunks[0].code;
}

/** A port as the fake scope builds it: postMessage records what it sends. */
export type RecordingPort = MessagePortLike & { readonly sent: unknown[] };

export type Processor = InstanceType<ProcessorClass> & { readonly port: RecordingPort };

export type WorkletScope = {
  /** Global property names in the scope after setup. */
  readonly globals: string[];
  /** Names the fresh context had that are not ECMAScript built-ins, and were removed. */
  readonly removed: string[];
  /** Processor classes registered so far, by name; they belong to the scope's realm. */
  readonly registered: Record<string, ProcessorClass>;
  /** Run a classic script (the bundled module) in the scope. */
  evaluate(code: string, filename: string): void;
  /** `typeof name` inside the scope. */
  typeOf(name: string): string;
  /** Construct a registered processor the way AudioWorkletNode does, with its options cloned into the scope. */
  construct(name: string, processorOptions: unknown): Processor;
  /** One render quantum: set currentFrame and currentTime, call process() with zeroed buffers made in the scope, return copies. */
  render(processor: Processor, frame: number, frames: number): { result: unknown; l: Float32Array; r: Float32Array };
};

/** Source of the setup function, compiled inside the scope so that everything it makes belongs to the scope's realm. */
const SETUP = `(function setup(allowed, rate) {
  const keep = new Set(allowed);
  const removed = [];
  for (const name of Object.getOwnPropertyNames(globalThis)) {
    if (!keep.has(name)) {
      delete globalThis[name];
      removed.push(name);
    }
  }
  const registered = {};
  class AudioWorkletProcessor {
    constructor() {
      const sent = [];
      this.port = { onmessage: null, sent, postMessage(message) { sent.push(message); } };
    }
  }
  const define = (name, value) =>
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true, enumerable: false });
  define('AudioWorkletProcessor', AudioWorkletProcessor);
  define('registerProcessor', function registerProcessor(name, processorCtor) {
    if (typeof processorCtor !== 'function') throw new TypeError('processorCtor is not a constructor');
    registered[name] = processorCtor;
  });
  define('sampleRate', rate);
  define('currentFrame', 0);
  define('currentTime', 0);
  function clone(value) {
    if (value === null || typeof value !== 'object') return value;
    if (ArrayBuffer.isView(value)) {
      const tag = Object.prototype.toString.call(value).slice(8, -1);
      return new globalThis[tag](value);
    }
    if (Array.isArray(value)) return Array.from(value, clone);
    const out = {};
    for (const key of Object.keys(value)) out[key] = clone(value[key]);
    return out;
  }
  function construct(name, options) {
    return new registered[name]({ processorOptions: clone(options) });
  }
  function render(processor, frame, frames) {
    globalThis.currentFrame = frame;
    globalThis.currentTime = frame / rate;
    const l = new Float32Array(frames);
    const r = new Float32Array(frames);
    const result = processor.process([], [[l, r]], {});
    return { result, l, r };
  }
  return { removed, registered, construct, render };
})`;

type SetupResult = {
  removed: string[];
  registered: Record<string, ProcessorClass>;
  construct(name: string, options: unknown): Processor;
  render(processor: Processor, frame: number, frames: number): { result: unknown; l: Float32Array; r: Float32Array };
};

/** A fresh scope for a context at `sampleRate`. */
export function workletScope(sampleRate: number): WorkletScope {
  const context = createContext({});
  const setup = runInContext(SETUP, context, { filename: 'worklet-scope.js' }) as (
    allowed: readonly string[],
    rate: number,
  ) => SetupResult;
  const scope = setup(ECMASCRIPT_GLOBALS, sampleRate);
  return {
    get globals() {
      return [...(runInContext('Object.getOwnPropertyNames(globalThis)', context) as string[])];
    },
    removed: [...scope.removed],
    registered: scope.registered,
    evaluate(code, filename) {
      runInContext(code, context, { filename });
    },
    typeOf(name) {
      if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error(`not an identifier: ${name}`);
      return runInContext(`typeof ${name}`, context) as string;
    },
    construct: (name, options) => scope.construct(name, options),
    render(processor, frame, frames) {
      const out = scope.render(processor, frame, frames);
      // Copy out of the scope's realm, as the audio thread hands samples to the output.
      return { result: out.result, l: Float32Array.from(out.l), r: Float32Array.from(out.r) };
    },
  };
}
