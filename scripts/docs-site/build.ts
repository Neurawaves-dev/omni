/**
 * Builds the docs site: `node scripts/docs-site/build.ts [--out out/docs-site]` (or `pnpm docs:site`).
 * Reads the markdown files listed in pages.ts, writes one HTML page each, a stylesheet and the images the
 * pages show. Writes only inside the output folder. Not deployed anywhere.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectPages } from './pages.ts';
import { createMarkdown, type LinkContext, type ParsedPage, parsePage, renderPage, rewriteLinks } from './render.ts';
import { documentFor, stylesheet } from './style.ts';

const REPO = fileURLToPath(new URL('../..', import.meta.url));

export type BuildReport = { outDir: string; pages: number; images: number; warnings: string[] };

export function buildSite(root: string = REPO, outDir: string = join(root, 'out', 'docs-site')): BuildReport {
  const md = createMarkdown();
  const parsed: ParsedPage[] = collectPages(root).map((page) => parsePage(md, page));
  const ctx: LinkContext = {
    root,
    outDir,
    byOut: new Map(parsed.map((p) => [p.page.out, p])),
    bySource: new Map(parsed.map((p) => [p.page.source, p])),
    warnings: [],
    copied: new Set(),
  };
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, 'assets'), { recursive: true });
  writeFileSync(join(outDir, 'assets', 'site.css'), stylesheet());
  for (const page of parsed) {
    rewriteLinks(ctx, page);
    const file = join(outDir, page.page.out);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, documentFor(page, renderPage(md, page)));
  }
  return { outDir, pages: parsed.length, images: ctx.copied.size, warnings: ctx.warnings };
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const flag = process.argv.indexOf('--out');
  const out = flag === -1 ? undefined : process.argv[flag + 1];
  const report = buildSite(REPO, out === undefined ? undefined : resolve(out));
  console.log(`docs site: ${report.pages} pages and ${report.images} images in ${report.outDir}`);
  for (const warning of report.warnings) console.log(`  note: ${warning}`);
}
