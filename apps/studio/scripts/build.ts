/**
 * Builds the studio with esbuild:
 * - the browser bundle from browser/main.ts (what the bundle guard scans), and
 * - the Worker from src/index.ts, with the browser bundle inlined as the
 *   `virtual:browser-app` module, to dist/worker.js (wrangler's `main`).
 * `--test` also builds the test entry (the Worker with a fake AI binding) to
 * dist/test-worker.js. Usage: node scripts/build.ts [--test]
 */
import { mkdirSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

export const STUDIO = fileURLToPath(new URL('..', import.meta.url));
export const DIST = join(STUDIO, 'dist');

/** Build a browser entry and return its code (minified ESM). */
export async function buildBrowser(entry = join(STUDIO, 'browser/main.ts')): Promise<string> {
  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    logLevel: 'silent',
  });
  return result.outputFiles[0]?.text ?? '';
}

/** Build a Worker entry to `outfile`, with `browserApp` as the `virtual:browser-app` module. */
export async function buildWorker(entry: string, outfile: string, browserApp: string): Promise<esbuild.Metafile> {
  mkdirSync(dirname(outfile), { recursive: true });
  const virtual: esbuild.Plugin = {
    name: 'browser-app',
    setup(build) {
      build.onResolve({ filter: /^virtual:browser-app$/ }, () => ({ path: 'browser-app', namespace: 'virtual' }));
      build.onLoad({ filter: /.*/, namespace: 'virtual' }, () => ({
        contents: `export default ${JSON.stringify(browserApp)};`,
        loader: 'js',
      }));
    },
  };
  const result = await esbuild.build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2023',
    mainFields: ['module', 'main'],
    conditions: ['workerd', 'worker', 'import', 'default'],
    // `cloudflare:workers` is the runtime's own. Node modules must never be reached: page-only code in shared
    // packages (CanvasKit loading) imports them, and tree shaking drops it; a test checks the output.
    external: ['cloudflare:*', 'node:*', ...builtinModules],
    plugins: [virtual],
    metafile: true,
    legalComments: 'none',
    logLevel: 'silent',
  });
  return result.metafile;
}

export async function buildAll(
  options: { test?: boolean } = {},
): Promise<{ worker: string; testWorker?: string; app: string }> {
  const app = await buildBrowser();
  const worker = join(DIST, 'worker.js');
  await buildWorker(join(STUDIO, 'src/index.ts'), worker, app);
  if (options.test !== true) return { worker, app };
  const testWorker = join(DIST, 'test-worker.js');
  await buildWorker(join(STUDIO, 'test/fixtures/worker.ts'), testWorker, app);
  return { worker, testWorker, app };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = await buildAll({ test: process.argv.includes('--test') });
  console.log(`built ${out.worker}${out.testWorker === undefined ? '' : ` and ${out.testWorker}`}`);
}
