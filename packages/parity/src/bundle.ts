/**
 * Bundles harness pages for the browser with Vite (Rolldown inside): ES
 * modules, the "browser" export condition, no minification, source maps.
 * Workspace packages resolve to their browser entries (@omni/render,
 * @omni/text), so a bundle that pulls in a Node module fails here.
 */
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { build, type Rolldown } from 'vite';

export type BundleOptions = {
  /** Entry modules by output name: `{ page: '/abs/page.ts' }` writes page.js. */
  entries: Record<string, string>;
  outDir: string;
  /**
   * One self-contained file per entry, with no shared chunks and no dynamic
   * imports (AudioWorklet modules). Default false.
   */
  single?: boolean;
  /** Empty outDir first. Default true. */
  clean?: boolean;
};

export type BundleResult = { files: { name: string; bytes: number }[]; ms: number };

type Output = Rolldown.RolldownOutput | Rolldown.RolldownOutput[];

function files(output: Output | unknown, outDir: string): { name: string; bytes: number }[] {
  const outputs = (Array.isArray(output) ? output : [output]) as Rolldown.RolldownOutput[];
  return outputs.flatMap((o) =>
    o.output
      .filter((c) => !c.fileName.endsWith('.map'))
      .map((c) => ({ name: c.fileName, bytes: statSync(join(outDir, c.fileName)).size })),
  );
}

async function once(entries: Record<string, string>, outDir: string, clean: boolean, single: boolean) {
  return build({
    configFile: false,
    logLevel: 'warn',
    mode: 'production',
    resolve: { conditions: ['browser', 'module', 'import', 'default'] },
    build: {
      outDir,
      emptyOutDir: clean,
      target: 'esnext',
      minify: false,
      sourcemap: true,
      modulePreload: false,
      reportCompressedSize: false,
      copyPublicDir: false,
      rolldownOptions: {
        input: entries,
        output: {
          format: 'es',
          entryFileNames: '[name].js',
          chunkFileNames: 'chunks/[name]-[hash].js',
          ...(single ? { codeSplitting: false } : {}),
        },
      },
    },
  });
}

/** Build the entries into outDir and list the files written. */
export async function bundle(options: BundleOptions): Promise<BundleResult> {
  const started = performance.now();
  const clean = options.clean ?? true;
  const written: { name: string; bytes: number }[] = [];
  if (options.single === true) {
    let first = clean;
    for (const [name, entry] of Object.entries(options.entries)) {
      written.push(...files(await once({ [name]: entry }, options.outDir, first, true), options.outDir));
      first = false;
    }
  } else {
    written.push(...files(await once(options.entries, options.outDir, clean, false), options.outDir));
  }
  return { files: written, ms: performance.now() - started };
}
