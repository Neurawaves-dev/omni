import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Application } from 'typedoc';
import { afterAll, describe, expect, it } from 'vitest';
import { renderEntry } from '../scripts/api/render.ts';
import { packageFingerprint } from '../src/cache/fingerprint.ts';
import { API_DIR, apiPackages, apiPage, docsIndex, docsPage } from '../src/docs.ts';
import { json, tempDir, text } from './helpers.ts';

const dir = tempDir('api-docs');
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** TypeDoc and the renderer on a file with one of everything. */
async function render(source: string): Promise<string> {
  writeFileSync(join(dir, 'index.ts'), source);
  writeFileSync(
    join(dir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        module: 'nodenext',
        moduleResolution: 'nodenext',
        target: 'ES2023',
        strict: true,
        noEmit: true,
      },
      include: ['index.ts'],
    }),
  );
  const app = await Application.bootstrap({
    entryPoints: [join(dir, 'index.ts')],
    tsconfig: join(dir, 'tsconfig.json'),
    skipErrorChecking: true,
    excludeInternal: true,
    excludePrivate: true,
    excludeProtected: true,
    readme: 'none',
    logLevel: 'Error',
  });
  const project = await app.convert();
  if (project === undefined) throw new Error('TypeDoc could not convert the file');
  return renderEntry(project, '@x/demo');
}

describe('the API page renderer', () => {
  it('writes a signature and the comment for functions, classes, interfaces, types, constants and enums', async () => {
    const page = await render(`
/** Add two numbers.
 * @param a The first.
 * @param b The second, default 0.
 * @returns The sum.
 * @throws Never.
 */
export function add(a: number, b = 0): number { return a + b; }

/** A counter. */
export class Counter {
  /** The count. */
  count = 0;
  private secret = 1;
  /** @internal */
  hidden = 2;
  constructor(start: number) { this.count = start; }
  /** Step by one. */
  inc(by?: number): void { this.count += by ?? 1; }
}

/** Options for a thing. */
export interface Options<T> {
  /** The name. */
  name: string;
  /** How many. */
  readonly count?: number;
  run(input: T): Promise<void>;
}

/** A pair. */
export type Pair = {
  left: string;
  /** The right side. */
  right?: number;
};
export type Id = string | number;

/** The answer. */
export const ANSWER: number = 42;

/** Colors. */
export enum Color {
  /** Warm. */
  Red,
  Blue,
}
`);
    expect(page).toContain('## `@x/demo`');
    expect(page).toMatch(
      /### Functions\n\n#### add\n\n```ts\nfunction add\(a: number, b: number = 0\): number\n```\n\nAdd two numbers\./,
    );
    expect(page).toContain('- `a`: The first.');
    expect(page).toContain('Returns: The sum.');
    expect(page).toContain('Throws: Never.');
    expect(page).toContain('class Counter\n  new(start: number)');
    expect(page).toContain('- `inc`: `inc(by?: number): void` Step by one.');
    expect(page).toContain('- `count`: `count: number` The count.');
    expect(page).not.toContain('secret');
    expect(page).not.toContain('hidden');
    expect(page).toContain('interface Options<T>');
    expect(page).toContain('- `count`: `readonly count?: number` How many.');
    expect(page).toContain('- `run`: `run(input: T): Promise<void>`');
    expect(page).toContain('type Pair = { ... }');
    expect(page).toContain('- `right`: `right?: number` The right side.');
    expect(page).toContain('type Id = string | number');
    expect(page).toContain('const ANSWER: number');
    expect(page).toContain('- `Red` Warm.');
    // Sources and file paths are not in the page: it is a signature list.
    expect(page).not.toContain('index.ts');
    expect(page).not.toContain(dir);
  });

  it('is the same text every time', async () => {
    const source = '/** One. */\nexport function one(): void {}\n/** Two. */\nexport function two(): void {}\n';
    expect(await render(source)).toBe(await render(source));
  });
});

describe('the generated API pages', () => {
  const packages = apiPackages();

  it('cover the packages of the workspace, one page each, listed in docs/api/README.md', () => {
    const names = packages.map((p) => p.name);
    for (const name of ['@omni/agent', '@omni/core', '@omni/llm', '@omni/render', '@omni/speech', '@omni/themes']) {
      expect(names).toContain(name);
    }
    const files = readdirSync(API_DIR).filter((f) => f.endsWith('.md') && f !== 'README.md');
    expect(files.sort()).toEqual(packages.map((p) => p.page).sort());
    for (const p of packages) expect(p.description.length, p.name).toBeGreaterThan(10);
  });

  it('are marked as generated, carry the source hash, and start with the package heading', () => {
    for (const p of packages) {
      const page = readFileSync(join(API_DIR, p.page), 'utf8');
      expect(page.startsWith(`# ${p.name}: API\n`), p.name).toBe(true);
      expect(page, p.name).toMatch(/Generated by `pnpm docs:api`[^\n]*do not edit\. source: [0-9a-f]{64} -->/);
      expect(page, p.name).toContain(`## \`${p.name}\``);
      expect(page, p.name).toMatch(/\n### (Functions|Classes|Interfaces|Types|Constants)\n/);
    }
  });

  it('say what the one-line index says: the reference is generated and not required reading', () => {
    const lines = docsIndex()
      .split('\n')
      .filter((l) => l.includes('api/'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('not required reading');
    expect(existsSync(join(API_DIR, 'README.md'))).toBe(true);
  });
});

describe('omni docs api', () => {
  it('lists the packages, and prints one package page by short or full name', async () => {
    const list = await json<{ topic: string; text: string }>(['docs', 'api'], dir);
    expect(list.topic).toBe('api');
    expect(list.text).toContain('| `@omni/llm` |');
    for (const name of ['llm', '@omni/llm']) {
      const page = await json<{ topic: string; package: string; text: string; stale: boolean }>(
        ['docs', 'api', name],
        dir,
      );
      expect(page).toMatchObject({ topic: 'api/llm', package: '@omni/llm' });
      expect(page.text).toContain('#### completeStructured');
    }
    const plain = await text(['docs', 'api', 'themes'], dir);
    expect(plain.code).toBe(0);
    expect(plain.out).toContain('# @omni/themes: API');
    expect(plain.out).toContain('#### generateTheme');
  });

  it('suggests the nearest package for a typo, and rejects extra words', async () => {
    const bad = await json<{ error: { code: string; message: string } }>(['docs', 'api', 'rendr'], dir, 1);
    expect(bad.error.code).toBe('OMNI_AGENT_UNKNOWN_TOPIC');
    expect(bad.error.message).toContain('Did you mean "render"?');
    expect((await text(['docs', 'api', 'core', 'extra'], dir)).code).toBe(2);
    expect((await text(['docs', 'render', 'extra'], dir)).code).toBe(2);
  });

  it('is served by docsPage as api and api/<package> (what omni_docs calls)', () => {
    expect(docsPage('api').text).toContain('# API reference');
    expect(docsPage('api/core').text).toContain('# @omni/core: API');
    expect(docsPage('api core').file).toBe('api/core.md');
  });

  it('says when a page is older than the package it describes', () => {
    const fake = join(dir, 'fake-api');
    mkdirSync(fake, { recursive: true });
    writeFileSync(join(fake, 'README.md'), '| `@omni/core` | [core.md](core.md) | Omni core: IR and time |\n');
    const page = (source: string): void =>
      writeFileSync(join(fake, 'core.md'), `# @omni/core: API\n\n<!-- source: ${source} -->\n`);
    page(packageFingerprint('@omni/core').hash);
    expect(apiPage('core', fake).stale).toBe(false);
    page('0'.repeat(64));
    expect(apiPage('core', fake).stale).toBe(true);
  });
});
