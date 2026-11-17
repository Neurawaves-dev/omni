/**
 * The agent docs (docs/agents): a one-page index first, then one topic page
 * on request. Shared by `omni docs` and the MCP `omni_docs` tool.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closest } from '@omni/core';
import { packageFingerprint } from './cache/fingerprint.ts';
import { agentError } from './errors.ts';

/** The folder of the agent docs in this checkout. */
export const DOCS_DIR = fileURLToPath(new URL('../../../docs/agents/', import.meta.url));

/** The generated API reference (`pnpm docs:api`): one page per package, opened only on request. */
export const API_DIR = fileURLToPath(new URL('../../../docs/api/', import.meta.url));

export type DocTopic = {
  /** The name to ask for: the page's file name without `.md`. */
  name: string;
  file: string;
  /** What the index says it covers, cut to one line. */
  covers: string;
};

/** The index page as written. */
export function docsIndex(dir: string = DOCS_DIR): string {
  const path = join(dir, 'INDEX.md');
  if (!existsSync(path)) {
    throw agentError('OMNI_AGENT_UNKNOWN_TOPIC', `There is no docs index at ${path}.`);
  }
  return readFileSync(path, 'utf8');
}

/** The topics the index lists, with the aliases the index uses for them (`Models` is `llm`). */
export function docsTopics(dir: string = DOCS_DIR): DocTopic[] {
  const topics: DocTopic[] = [];
  const known = new Set(
    readdirSync(dir)
      .filter((f) => f.endsWith('.md') && f !== 'INDEX.md')
      .map((f) => f.slice(0, -3)),
  );
  const seen = new Set<string>();
  for (const line of docsIndex(dir).split('\n')) {
    const row = /^\|\s*[^|]+\|\s*\[([^\]]+)\]\(([^)]+\.md)\)\s*\|\s*(.*?)\s*\|\s*$/.exec(line);
    if (row === null) continue;
    const file = row[2] as string;
    if (file.includes('/')) continue;
    const name = file.slice(0, -3);
    if (!known.has(name) || seen.has(name)) continue;
    seen.add(name);
    const covers = (row[3] as string).replace(/\s+/g, ' ');
    topics.push({ name, file, covers: covers.length > 100 ? `${covers.slice(0, 99)}…` : covers });
  }
  for (const name of [...known].sort()) {
    if (!seen.has(name)) topics.push({ name, file: `${name}.md`, covers: '' });
  }
  return topics;
}

/** One error entry: the `###` section of a code in errors.md. */
function errorSection(dir: string, code: string): string | undefined {
  const lines = readFileSync(join(dir, 'errors.md'), 'utf8').split('\n');
  const start = lines.findIndex((l) => l.trim() === `### ${code}`);
  if (start < 0) return undefined;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,3} /.test(lines[i] as string)) {
      end = i;
      break;
    }
  }
  return `${lines.slice(start, end).join('\n').trimEnd()}\n`;
}

export type DocPage = { topic: string; file: string; text: string };

/** One topic page by name, or the entry of an error code (`OMNI_CORE_BAD_ID`). Throws OMNI_AGENT_UNKNOWN_TOPIC. */
export function docsPage(name: string, dir: string = DOCS_DIR): DocPage {
  const api = /^api(?:[/: ]+(.*))?$/i.exec(name.trim());
  if (api !== null) {
    const page = apiPage(api[1]?.trim());
    return {
      topic: page.topic,
      file: `api/${page.file}`,
      text: page.stale
        ? `${page.text}\n> This page was generated from older sources of ${page.package}: run \`pnpm docs:api\`.\n`
        : page.text,
    };
  }
  if (/^OMNI_[A-Z0-9_]+$/.test(name)) {
    const text = errorSection(dir, name);
    if (text === undefined) {
      throw agentError('OMNI_AGENT_UNKNOWN_TOPIC', `errors.md has no entry for ${name}.`, {
        hint: 'Check the code in the error message, or run `omni docs errors` for the whole catalog.',
      });
    }
    return { topic: name, file: 'errors.md', text };
  }
  const wanted = name.toLowerCase().replace(/\.md$/, '');
  const topics = docsTopics(dir);
  const found = topics.find((t) => t.name === wanted);
  if (found === undefined) {
    const near = closest(
      wanted,
      topics.map((t) => t.name),
    );
    throw agentError(
      'OMNI_AGENT_UNKNOWN_TOPIC',
      `There is no docs topic "${name}".${near === undefined ? '' : ` Did you mean "${near}"?`} Topics: ${topics.map((t) => t.name).join(', ')}.`,
    );
  }
  return { topic: found.name, file: found.file, text: readFileSync(join(dir, found.file), 'utf8') };
}

export type ApiPackage = { name: string; page: string; description: string };

/** The packages that have an API page, from the table in docs/api/README.md. */
export function apiPackages(dir: string = API_DIR): ApiPackage[] {
  const index = join(dir, 'README.md');
  if (!existsSync(index)) {
    throw agentError('OMNI_AGENT_UNKNOWN_TOPIC', `There is no API reference at ${dir}.`, {
      hint: 'Generate it with `pnpm docs:api` in the Omni checkout.',
    });
  }
  const packages: ApiPackage[] = [];
  for (const line of readFileSync(index, 'utf8').split('\n')) {
    const row = /^\|\s*`(@omni\/[^`]+)`\s*\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|\s*(.*?)\s*\|\s*$/.exec(line);
    if (row !== null)
      packages.push({
        name: row[1] as string,
        page: row[3] as string,
        description: (row[4] as string).replace(/\\\|/g, '|'),
      });
  }
  return packages;
}

export type ApiPage = {
  topic: string;
  package: string;
  file: string;
  text: string;
  /** The package changed after the page was generated. */
  stale: boolean;
};

/** The generated page of one package (`core` or `@omni/core`), or the list of packages for `api`. Throws OMNI_AGENT_UNKNOWN_TOPIC. */
export function apiPage(name: string | undefined, dir: string = API_DIR): ApiPage {
  if (name === undefined || name === '') {
    const text = readFileSync(join(dir, 'README.md'), 'utf8');
    apiPackages(dir);
    return { topic: 'api', package: '', file: 'README.md', text, stale: false };
  }
  const packages = apiPackages(dir);
  const wanted = name.startsWith('@omni/') ? name : `@omni/${name}`;
  const found = packages.find((p) => p.name === wanted);
  if (found === undefined) {
    const near = closest(
      wanted,
      packages.map((p) => p.name),
    );
    throw agentError(
      'OMNI_AGENT_UNKNOWN_TOPIC',
      `There is no API page for "${name}".${near === undefined ? '' : ` Did you mean "${near.slice(6)}"?`} Packages: ${packages.map((p) => p.name.slice(6)).join(', ')}.`,
    );
  }
  const text = readFileSync(join(dir, found.page), 'utf8');
  const recorded = /source: ([0-9a-f]{64})/.exec(text)?.[1];
  let stale = false;
  try {
    stale = recorded !== undefined && packageFingerprint(found.name).hash !== recorded;
  } catch {
    // A package that is not next to the agent (an installed copy) cannot be compared.
  }
  return { topic: `api/${found.name.slice(6)}`, package: found.name, file: found.page, text, stale };
}
