/**
 * Builds the studio with esbuild:
 * - the browser app from browser/main.tsx (Preact) to dist/public, with code
 *   splitting (the live lesson page and the hosted engine's LiveKit client load
 *   on demand), hashed file names, the generated theme tokens, the fonts and
 *   CanvasKit's wasm, which the Worker serves as static assets (the `ASSETS`
 *   binding), and
 * - the Worker from src/index.ts to dist/worker.js (wrangler's `main`).
 * `--test` also builds the test entry (the Worker with a fake AI binding) to
 * dist/test-worker.js. Usage: node scripts/build.ts [--test]
 */
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { builtinModules, createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { themeEntries, themeReports, tokensCss } from './ui-themes.ts';

export const STUDIO = fileURLToPath(new URL('..', import.meta.url));
export const DIST = join(STUDIO, 'dist');
export const PUBLIC = join(DIST, 'public');

const require = createRequire(import.meta.url);

/** One file of the browser build, with its path under dist/public. Text files carry their text. */
export type BrowserFile = { path: string; bytes: Uint8Array; text?: string };

export type BrowserBuild = {
  files: BrowserFile[];
  /** The entry's chunk and what it loads at once, as paths under dist/public. */
  initial: string[];
};

const TEXT = /\.(?:js|css|html|svg|json|txt)$/;
const file = (path: string, content: string | Uint8Array): BrowserFile =>
  typeof content === 'string'
    ? { path, bytes: new TextEncoder().encode(content), text: content }
    : { path, bytes: content, ...(TEXT.test(path) ? { text: new TextDecoder().decode(content) } : {}) };

const hash = (content: string): string => createHash('sha256').update(content).digest('hex').slice(0, 10);

/** The theme menu's entries, as a module the browser bundle imports (the themes package itself stays out of it). */
const themesModule: esbuild.Plugin = {
  name: 'themes',
  setup(build) {
    build.onResolve({ filter: /^virtual:themes$/ }, () => ({ path: 'themes', namespace: 'virtual' }));
    // The gallery's facts (descriptions, fonts, contrast results) are computed here, so the page that shows them
    // does not carry the checks.
    build.onResolve({ filter: /^virtual:theme-report$/ }, () => ({ path: 'theme-report', namespace: 'virtual' }));
    build.onLoad({ filter: /.*/, namespace: 'virtual' }, (args) => ({
      contents:
        args.path === 'themes'
          ? `export const THEMES = ${JSON.stringify(themeEntries())};`
          : `export const THEME_REPORTS = ${JSON.stringify(themeReports())};`,
      loader: 'js',
    }));
  },
};

/**
 * CanvasKit's loader (Emscripten) mentions `fs` and `path` in a branch that runs only under Node. In a browser those
 * branches never run, so the two names resolve to empty modules, as bundlers for the web do.
 */
const emptyNodeModules: esbuild.Plugin = {
  name: 'empty-node-modules',
  setup(build) {
    build.onResolve({ filter: /^(?:fs|path)$/ }, (args) => ({ path: args.path, namespace: 'empty-node' }));
    build.onLoad({ filter: /.*/, namespace: 'empty-node' }, () => ({ contents: 'module.exports = {};', loader: 'js' }));
  },
};

const common = {
  bundle: true,
  write: false,
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  logLevel: 'silent',
  // Preact only reads this for its debug build.
  define: { 'process.env.NODE_ENV': '"production"' },
} as const satisfies esbuild.BuildOptions;

const HTML = (js: string, css: string[], boot: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#f6f1e8">
<title>Omni studio</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
${css.map((href) => `<link rel="stylesheet" href="/${href}">`).join('\n')}
<script src="/${boot}"></script>
<script type="module" src="/${js}"></script>
</head>
<body>
<div id="app"></div>
<noscript>The Omni studio needs JavaScript.</noscript>
</body>
</html>
`;

/**
 * Build the browser app in memory. `entry` replaces browser/main.tsx (the guard's tests plant code there);
 * without it the full build also holds the fonts and the wasm module, which `writeBrowser` copies.
 */
export async function buildBrowser(entry = join(STUDIO, 'browser/main.tsx')): Promise<BrowserBuild> {
  const real = entry === join(STUDIO, 'browser/main.tsx');
  const main = await esbuild.build({
    ...common,
    entryPoints: { main: entry, ...(real ? { studio: join(STUDIO, 'browser/styles/studio.css') } : {}) },
    format: 'esm',
    splitting: true,
    platform: 'browser',
    outdir: join(STUDIO, 'dist/.build'),
    entryNames: 'assets/[name]-[hash]',
    chunkNames: 'assets/[name]-[hash]',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    absWorkingDir: STUDIO,
    plugins: [themesModule, emptyNodeModules],
    metafile: true,
  });
  const boot = await esbuild.build({
    ...common,
    entryPoints: { boot: join(STUDIO, 'browser/boot.ts') },
    format: 'iife',
    platform: 'browser',
    outdir: join(STUDIO, 'dist/.build'),
    entryNames: 'assets/[name]-[hash]',
    absWorkingDir: STUDIO,
    metafile: true,
  });
  const files: BrowserFile[] = [];
  const out = (r: esbuild.BuildResult) => r.outputFiles ?? [];
  const rel = (p: string) => relative(join(STUDIO, 'dist/.build'), p);
  for (const o of [...out(main), ...out(boot)]) files.push(file(rel(o.path), o.contents));
  const find = (re: RegExp) => files.find((f) => re.test(f.path))?.path;
  const js = find(/^assets\/main-.*\.js$/) as string;
  const bootJs = find(/^assets\/boot-.*\.js$/) as string;
  const css = find(/^assets\/studio-.*\.css$/);
  const generated = real ? tokensCss() : '';
  const tokens = `assets/tokens-${hash(generated)}.css`;
  if (real) files.push(file(tokens, generated));
  files.push(
    file('index.html', HTML(js, real ? [tokens, ...(css === undefined ? [] : [css])] : [], bootJs)),
    file('favicon.svg', readFileSync(join(STUDIO, 'browser/favicon.svg'), 'utf8')),
  );
  // What the page loads before it shows anything: the entry chunk and the chunks it imports statically.
  const meta = main.metafile.outputs;
  const initial = new Set<string>();
  const visit = (path: string) => {
    if (initial.has(path)) return;
    initial.add(path);
    for (const imp of meta[path]?.imports ?? []) if (imp.kind === 'import-statement') visit(imp.path);
  };
  for (const path of Object.keys(meta)) if (/\/main-[^/]*\.js$/.test(path)) visit(path);
  return { files, initial: [...initial].map((p) => relative('dist/.build', p)) };
}

/** The directory of packages/text/fonts (the files and licenses the UI and the canvas draw with). */
export const fontsDir = (): string => dirname(require.resolve('@omni/text/fonts/manifest.json'));

/** The directory holding canvaskit.wasm of the full build, the one @omni/render loads. */
export const canvasKitDir = (): string =>
  dirname(createRequire(require.resolve('@omni/render/package.json')).resolve('canvaskit-wasm/full'));

/** Write a browser build to dist/public, with the fonts, the wasm module and the voice tap's worklet. */
export function writeBrowser(build: BrowserBuild): void {
  rmSync(PUBLIC, { recursive: true, force: true });
  mkdirSync(PUBLIC, { recursive: true });
  for (const f of build.files) {
    const target = join(PUBLIC, f.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, f.bytes);
  }
  cpSync(fontsDir(), join(PUBLIC, 'fonts'), { recursive: true, filter: (p) => !p.endsWith('manifest.json') });
  mkdirSync(join(PUBLIC, 'canvaskit'), { recursive: true });
  cpSync(join(canvasKitDir(), 'canvaskit.wasm'), join(PUBLIC, 'canvaskit/canvaskit.wasm'));
  cpSync(join(STUDIO, 'browser/worklet/ptt-tap.js'), join(PUBLIC, 'ptt-tap.js'));
  copyScenes();
}

const EXAMPLES = join(STUDIO, '../../examples');

/**
 * The studio canvas's scenes and the theme gallery's stills, as static files: the JSON example scenes (and the one
 * image they name, at the relative path the scenes use), and the ten gallery stills.
 */
function copyScenes(): void {
  mkdirSync(join(PUBLIC, 'scenes/json'), { recursive: true });
  cpSync(join(EXAMPLES, 'json'), join(PUBLIC, 'scenes/json'), { recursive: true });
  mkdirSync(join(PUBLIC, 'scenes/spine/assets'), { recursive: true });
  cpSync(join(EXAMPLES, 'spine/assets/tile.png'), join(PUBLIC, 'scenes/spine/assets/tile.png'));
  cpSync(join(EXAMPLES, 'gallery/themes'), join(PUBLIC, 'gallery/themes'), { recursive: true });
}

/** Build a Worker entry to `outfile`. The browser app is not in it: the Worker serves dist/public through `ASSETS`. */
export async function buildWorker(entry: string, outfile: string): Promise<esbuild.Metafile> {
  mkdirSync(dirname(outfile), { recursive: true });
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
    metafile: true,
    legalComments: 'none',
    logLevel: 'silent',
  });
  return result.metafile;
}

export async function buildAll(
  options: { test?: boolean } = {},
): Promise<{ worker: string; testWorker?: string; browser: BrowserBuild }> {
  const browser = await buildBrowser();
  writeBrowser(browser);
  rmSync(join(DIST, '.build'), { recursive: true, force: true });
  const worker = join(DIST, 'worker.js');
  await buildWorker(join(STUDIO, 'src/index.ts'), worker);
  if (options.test !== true) return { worker, browser };
  const testWorker = join(DIST, 'test-worker.js');
  await buildWorker(join(STUDIO, 'test/fixtures/worker.ts'), testWorker);
  return { worker, testWorker, browser };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = await buildAll({ test: process.argv.includes('--test') });
  console.log(`built ${out.worker}${out.testWorker === undefined ? '' : ` and ${out.testWorker}`}, and ${PUBLIC}`);
}
