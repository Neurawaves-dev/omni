/**
 * Which repository files become pages of the docs site, and where each page is written.
 * Every source is a markdown file in the repo; the site never invents content, apart from the
 * list of packages, which is built from the package READMEs' first sentences.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

export type SitePage = {
  /** Repo-relative path with forward slashes. A virtual page has a path that need not exist; it only anchors relative links. */
  source: string;
  /** Output path inside the site, with forward slashes. */
  out: string;
  title: string;
  markdown: string;
};

/** The output path for a markdown source. Folders keep their shape; `README.md` becomes `index.html`. */
export function outFor(source: string): string {
  if (source === 'docs/agents/INDEX.md') return 'index.html';
  if (source === 'README.md') return 'overview.html';
  if (source === 'docs/kiro.md') return 'kiro.html';
  const withoutDocs = source.startsWith('docs/agents/')
    ? source.slice('docs/agents/'.length)
    : source.startsWith('docs/')
      ? source.slice('docs/'.length)
      : source;
  const dir = posix.dirname(withoutDocs);
  const name = posix.basename(withoutDocs, '.md').toLowerCase();
  const file = name === 'readme' ? 'index.html' : `${name}.html`;
  return dir === '.' ? file : `${dir}/${file}`;
}

/** The first `# ` heading, or the file name. */
export function titleOf(markdown: string, fallback: string): string {
  const match = /^# +(.+?)\s*$/m.exec(markdown);
  return match ? (match[1] as string).replace(/[`*_]/g, '') : fallback;
}

function listMarkdown(root: string, dir: string): string[] {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => `${dir}/${f}`);
}

function listDirs(root: string, dir: string): string[] {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(abs, e.name, 'README.md')))
    .map((e) => `${dir}/${e.name}`)
    .sort();
}

/** Every markdown source the site includes, in a fixed order. */
export function sourceFiles(root: string): string[] {
  const files = [
    ...listMarkdown(root, 'docs/agents'),
    ...listMarkdown(root, 'docs/api'),
    ...listMarkdown(root, 'docs/contracts'),
    ...listMarkdown(root, 'docs/research'),
    ...listMarkdown(root, 'docs/submission'),
    'docs/kiro.md',
    'docs/progress/STATUS.md',
    'docs/progress/LOG.md',
    'README.md',
    ...listDirs(root, 'packages').map((d) => `${d}/README.md`),
    'apps/studio/README.md',
    'apps/studio/RUNBOOK.md',
    'examples/README.md',
    'examples/gallery/README.md',
    ...listDirs(root, 'examples/gallery').map((d) => `${d}/README.md`),
    'kiro/power-omni/README.md',
  ];
  return files.filter((f) => existsSync(join(root, f)));
}

/** The first sentence of a package README's second paragraph, without markdown marks. */
function summary(markdown: string): string {
  const paragraph = markdown.split(/\n\s*\n/).find((p, i) => i > 0 && !p.startsWith('#') && p.trim() !== '');
  const text = (paragraph ?? '').replace(/[`*_]/g, '').replace(/\s+/g, ' ').trim();
  const end = text.search(/\.(\s|$)/);
  return end === -1 ? text : text.slice(0, end + 1);
}

function packagesIndex(pages: SitePage[]): SitePage {
  const rows = pages
    .filter((p) => /^packages\/[^/]+\/README\.md$/.test(p.source))
    .map((p) => {
      const name = p.source.split('/')[1] as string;
      return `| [\`@omni/${name}\`](${name}/README.md) | ${summary(p.markdown).replaceAll('|', '/')} |`;
    });
  const markdown = [
    '# Packages',
    '',
    'Each package has a README of at most one page.',
    '',
    '| Package | What it is |',
    '|---|---|',
    ...rows,
    '',
  ].join('\n');
  return { source: 'packages/INDEX.md', out: 'packages/index.html', title: 'Packages', markdown };
}

export function collectPages(root: string): SitePage[] {
  const pages: SitePage[] = sourceFiles(root).map((source) => {
    const markdown = readFileSync(join(root, source), 'utf8');
    return { source, out: outFor(source), title: titleOf(markdown, source), markdown };
  });
  pages.push(packagesIndex(pages));
  const seen = new Map<string, string>();
  for (const page of pages) {
    const other = seen.get(page.out);
    if (other !== undefined) throw new Error(`docs site: ${page.source} and ${other} both write ${page.out}`);
    seen.set(page.out, page.source);
  }
  return pages;
}
