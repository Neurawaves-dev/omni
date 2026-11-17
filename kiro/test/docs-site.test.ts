/**
 * The docs site (scripts/docs-site): built from the real repository into a temp folder, then read back.
 * Every relative link and image must lead to a file that exists and, when it names a heading, to an id that
 * exists. The page uses no script and no outside file, takes its colors from the clay theme, and fits a phone.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clay, contrastRatio, toCssVariables } from '@omni/themes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildSite } from '../../scripts/docs-site/build.ts';
import { outFor, titleOf } from '../../scripts/docs-site/pages.ts';
import { slug } from '../../scripts/docs-site/render.ts';
import { linkColor } from '../../scripts/docs-site/style.ts';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const OUT = mkdtempSync(join(tmpdir(), 'omni-docs-site-'));
afterAll(() => rmSync(OUT, { recursive: true, force: true }));

function htmlFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? htmlFiles(join(dir, e.name)) : e.name.endsWith('.html') ? [join(dir, e.name)] : [],
  );
}

describe('page names', () => {
  it('give the index the home page and keep one page per topic', () => {
    expect(outFor('docs/agents/INDEX.md')).toBe('index.html');
    expect(outFor('docs/agents/render.md')).toBe('render.html');
    expect(outFor('docs/api/README.md')).toBe('api/index.html');
    expect(outFor('docs/api/core.md')).toBe('api/core.html');
    expect(outFor('docs/progress/STATUS.md')).toBe('progress/status.html');
    expect(outFor('packages/core/README.md')).toBe('packages/core/index.html');
    expect(outFor('apps/studio/RUNBOOK.md')).toBe('apps/studio/runbook.html');
  });

  it('slug headings the way GitHub does, and take the first heading as the title', () => {
    expect(slug('Hosted engine (R15.7 to R15.9)')).toBe('hosted-engine-r157-to-r159');
    expect(slug('Studio canvas (`/studio`)')).toBe('studio-canvas-studio');
    expect(titleOf('text\n\n# The `omni` CLI\n', 'x')).toBe('The omni CLI');
  });
});

describe('the built site', () => {
  let report: ReturnType<typeof buildSite>;
  beforeAll(() => {
    report = buildSite(REPO, join(OUT, 'site'));
  }, 60_000);

  const site = join(OUT, 'site');

  it('has the index as its home page and a page for every topic doc', () => {
    expect(readFileSync(join(site, 'index.html'), 'utf8')).toContain('Omni topic docs for agents');
    for (const file of readdirSync(join(REPO, 'docs/agents')).filter((f) => f.endsWith('.md') && f !== 'INDEX.md')) {
      expect(existsSync(join(site, file.replace(/\.md$/, '.html'))), file).toBe(true);
    }
    expect(report.pages).toBeGreaterThanOrEqual(40);
  });

  it('has no dead link, image or heading anchor', () => {
    const ids = new Map<string, Set<string>>();
    const files = htmlFiles(site);
    for (const file of files) {
      ids.set(file, new Set([...readFileSync(file, 'utf8').matchAll(/ id="([^"]+)"/g)].map((m) => m[1] as string)));
    }
    let checked = 0;
    for (const file of files) {
      const html = readFileSync(file, 'utf8');
      for (const m of html.matchAll(/(?:href|src)="([^"]*)"/g)) {
        const url = m[1] as string;
        if (/^[a-z][a-z0-9+.-]*:/i.test(url)) continue;
        const [path = '', fragment] = url.split('#');
        const target = path === '' ? file : resolve(dirname(file), path);
        expect(existsSync(target) && statSync(target).isFile(), `${file} links to ${url}`).toBe(true);
        if (fragment !== undefined && target.endsWith('.html')) {
          expect(ids.get(target)?.has(fragment), `${file} links to ${url}`).toBe(true);
        }
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  it('reports no missing heading and only the files that later deliverables add', () => {
    expect(report.warnings.filter((w) => w.includes('no heading'))).toEqual([]);
    const missing = report.warnings.filter((w) => w.endsWith('does not exist'));
    expect(missing.every((w) => w.includes('examples/demo/') || w.includes('docs/submission/'))).toBe(true);
  });

  it('loads nothing from outside and runs no script', () => {
    for (const file of htmlFiles(site)) {
      const html = readFileSync(file, 'utf8');
      expect(html, file).not.toMatch(/<script/i);
      expect(html, file).not.toMatch(/<(?:link|img|iframe)[^>]+(?:src|href)="(?:https?:)?\/\//i);
      expect(html, file).toContain('name="viewport" content="width=device-width, initial-scale=1"');
    }
    const css = readFileSync(join(site, 'assets', 'site.css'), 'utf8');
    expect(css).not.toMatch(/@import|url\(|@font-face/);
  });

  it('takes its colors from the clay theme and keeps links readable', () => {
    const css = readFileSync(join(site, 'assets', 'site.css'), 'utf8');
    for (const [name, value] of Object.entries(toCssVariables(clay))) expect(css).toContain(`${name}: ${value};`);
    expect(css).toContain('--omni-color-bg: #f8f3e9;');
    expect(contrastRatio(linkColor(), clay.colors.bg.srgb)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(linkColor(), clay.colors.surface.srgb)).toBeGreaterThanOrEqual(4.5);
  });

  it('lets tables and code scroll inside their box instead of widening the page', () => {
    const css = readFileSync(join(site, 'assets', 'site.css'), 'utf8');
    expect(css).toMatch(/\.table-wrap \{[^}]*overflow-x: auto/);
    expect(css).toMatch(/pre \{[^}]*overflow-x: auto/);
    expect(readFileSync(join(site, 'render.html'), 'utf8')).toContain('<div class="table-wrap">');
    expect(readFileSync(join(site, 'index.html'), 'utf8')).toContain('<td data-label="Covers">');
    expect(css).toMatch(/@media \(max-width: 40rem\)[^@]*td::before/);
  });
});
