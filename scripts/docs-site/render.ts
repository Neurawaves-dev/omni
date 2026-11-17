/**
 * Markdown to HTML for the docs site, with markdown-it (MIT): heading ids that match GitHub's, and every
 * relative link and image rewritten for the site. A link to another page becomes a link between output files;
 * a link to a repository file that is not a page (source code, a folder) becomes plain code text, because a
 * static site cannot open it; a missing target is reported and also becomes plain text, so no link is dead.
 */
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import MarkdownIt, { type Token } from 'markdown-it';
import type { SitePage } from './pages.ts';

const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
const MAX_IMAGE_BYTES = 700_000;

/** GitHub's heading slug: lowercase, punctuation dropped, spaces to hyphens. */
export function slug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

function textOf(tokens: Token[] | null): string {
  return (tokens ?? [])
    .map((t) => (t.type === 'softbreak' ? ' ' : t.type === 'text' || t.type === 'code_inline' ? t.content : ''))
    .join('');
}

export type ParsedPage = { page: SitePage; tokens: Token[]; ids: Set<string> };

export function createMarkdown(): MarkdownIt {
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
  md.renderer.rules.table_open = () => '<div class="table-wrap"><table>\n';
  md.renderer.rules.table_close = () => '</table></div>\n';
  return md;
}

/** Parse a page and give each heading an id, the way GitHub does (a repeated heading gets `-1`, `-2`). */
export function parsePage(md: MarkdownIt, page: SitePage): ParsedPage {
  const tokens = md.parse(page.markdown, {});
  const ids = new Set<string>();
  const seen = new Map<string, number>();
  for (const [i, token] of tokens.entries()) {
    if (token.type !== 'heading_open') continue;
    const base = slug(textOf(tokens[i + 1]?.children ?? null));
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    const id = count === 0 ? base : `${base}-${count}`;
    ids.add(id);
    token.attrSet('id', id);
  }
  labelCells(tokens);
  return { page, tokens, ids };
}

/** Give every body cell its column's heading in `data-label`, so a phone can stack the cells with their labels. */
function labelCells(tokens: Token[]): void {
  let headings: string[] = [];
  let column = 0;
  let inHead = false;
  for (const [i, token] of tokens.entries()) {
    if (token.type === 'thead_open') {
      inHead = true;
      headings = [];
    } else if (token.type === 'thead_close') inHead = false;
    else if (token.type === 'tr_open') column = 0;
    else if (token.type === 'th_open' && inHead) headings.push(textOf(tokens[i + 1]?.children ?? null));
    else if (token.type === 'td_open') {
      token.attrSet('data-label', headings[column] ?? '');
      column += 1;
    }
  }
}

export type Link = { kind: 'page' | 'asset'; href: string } | { kind: 'plain'; reason: string };

export type LinkContext = {
  root: string;
  outDir: string;
  byOut: Map<string, ParsedPage>;
  bySource: Map<string, ParsedPage>;
  warnings: string[];
  copied: Set<string>;
};

/** The relative URL from one output file to another. */
export function relativeUrl(fromOut: string, toOut: string): string {
  return posix.relative(posix.dirname(fromOut), toOut) || posix.basename(toOut);
}

function pageFor(ctx: LinkContext, target: string): ParsedPage | undefined {
  const direct = ctx.bySource.get(target);
  if (direct) return direct;
  const dir = target.replace(/\/$/, '');
  return ctx.bySource.get(`${dir}/README.md`) ?? ctx.bySource.get(`${dir}/INDEX.md`);
}

function copyAsset(ctx: LinkContext, from: SitePage, target: string): Link {
  const file = join(ctx.root, target);
  if (statSync(file).size > MAX_IMAGE_BYTES)
    return { kind: 'plain', reason: `${target} is over ${MAX_IMAGE_BYTES} bytes` };
  const out = `files/${target}`;
  if (!ctx.copied.has(out)) {
    mkdirSync(dirname(join(ctx.outDir, out)), { recursive: true });
    copyFileSync(file, join(ctx.outDir, out));
    ctx.copied.add(out);
  }
  return { kind: 'asset', href: relativeUrl(from.out, out) };
}

function safeDecode(text: string): string {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
}

export function resolveLink(ctx: LinkContext, from: ParsedPage, href: string, image: boolean): Link | 'keep' {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return 'keep';
  const hash = href.indexOf('#');
  const path = safeDecode(hash === -1 ? href : href.slice(0, hash));
  const fragment = hash === -1 ? '' : href.slice(hash + 1);
  if (path === '') {
    if (fragment !== '' && !from.ids.has(fragment))
      ctx.warnings.push(`${from.page.source}: no heading for #${fragment}`);
    return 'keep';
  }
  const target = posix.normalize(posix.join(posix.dirname(from.page.source), path));
  if (target.startsWith('..')) return { kind: 'plain', reason: 'outside the repository' };
  const page = pageFor(ctx, target);
  if (page && !image) {
    let url = relativeUrl(from.page.out, page.page.out);
    if (fragment !== '') {
      if (page.ids.has(fragment)) url += `#${fragment}`;
      else ctx.warnings.push(`${from.page.source}: ${path} has no heading #${fragment}`);
    }
    return { kind: 'page', href: url };
  }
  const exists = existsSync(join(ctx.root, target));
  if (!exists) ctx.warnings.push(`${from.page.source}: ${path} does not exist`);
  if (exists && IMAGE.test(target) && statSync(join(ctx.root, target)).isFile())
    return copyAsset(ctx, from.page, target);
  return { kind: 'plain', reason: exists ? 'a repository file that is not a page' : 'not in the repository' };
}

/** Rewrite every link and image of a parsed page for the site. */
export function rewriteLinks(ctx: LinkContext, parsed: ParsedPage): void {
  for (const block of parsed.tokens) {
    let closeAsSpan = false;
    for (const token of block.children ?? []) {
      if (token.type === 'link_open' || token.type === 'image') {
        const attr = token.type === 'image' ? 'src' : 'href';
        const original = token.attrGet(attr) ?? '';
        const link = resolveLink(ctx, parsed, original, token.type === 'image');
        if (link === 'keep') {
          if (token.type === 'link_open' && /^https?:/i.test(original)) token.attrSet('rel', 'noopener');
          continue;
        }
        if (link.kind === 'plain') {
          if (token.type === 'image') {
            token.type = 'text';
            token.content = `[image: ${token.content}]`;
            token.children = null;
            token.attrs = null;
          } else {
            token.tag = 'span';
            token.attrs = [
              ['class', 'repo-path'],
              ['title', `In the repository: ${original}`],
            ];
            closeAsSpan = true;
          }
          continue;
        }
        token.attrSet(attr, link.href);
        if (token.type === 'image') token.attrSet('loading', 'lazy');
      } else if (token.type === 'link_close' && closeAsSpan) {
        token.tag = 'span';
        closeAsSpan = false;
      }
    }
  }
}

export function renderPage(md: MarkdownIt, parsed: ParsedPage): string {
  return md.renderer.render(parsed.tokens, md.options, {});
}
