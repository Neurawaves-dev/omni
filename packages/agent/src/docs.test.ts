import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMMANDS } from './cli.ts';
import { DOCS_DIR, docsIndex, docsPage, docsTopics } from './docs.ts';
import { TOOL_NAMES } from './mcp/tools.ts';

const read = (file: string): string => readFileSync(join(DOCS_DIR, file), 'utf8');
const lines = (text: string): number => text.replace(/\n$/, '').split('\n').length;

describe('the agent docs', () => {
  it('start from an index of at most 60 lines, and every link in it leads somewhere', () => {
    const index = docsIndex();
    expect(lines(index)).toBeLessThanOrEqual(60);
    for (const link of index.matchAll(/\]\((?!https?:)([^)#]+)(?:#[^)]*)?\)/g)) {
      expect(existsSync(join(DOCS_DIR, link[1] as string)), `INDEX links to ${link[1]}`).toBe(true);
    }
  });

  it('keep every topic page under about 150 lines, and list every page in the index', () => {
    const pages = readdirSync(DOCS_DIR).filter((f) => f.endsWith('.md') && f !== 'INDEX.md' && f !== 'errors.md');
    for (const page of pages) expect(lines(read(page)), page).toBeLessThanOrEqual(150);
    const topics = docsTopics().map((t) => t.file);
    for (const page of [...pages, 'errors.md']) expect(topics, `${page} is not in INDEX.md`).toContain(page);
    expect(topics).toEqual(expect.arrayContaining(['cli.md', 'mcp.md']));
  });

  it('describe every command in cli.md and every tool in mcp.md', () => {
    const cli = read('cli.md');
    for (const command of COMMANDS) {
      expect(cli, `cli.md does not mention ${command.name}`).toContain(`\`${command.name}`);
    }
    const mcp = read('mcp.md');
    for (const tool of TOOL_NAMES) expect(mcp, `mcp.md does not mention ${tool}`).toContain(tool);
    expect(TOOL_NAMES).toHaveLength(10);
  });

  it('serve pages and error entries through docsPage', () => {
    expect(docsPage('cli').text).toContain('# The `omni` CLI');
    expect(docsPage('mcp.md').file).toBe('mcp.md');
    expect(docsPage('OMNI_AGENT_CONFIRM').text).toContain('confirm: true');
  });
});
