/**
 * The power in kiro/power-omni against what Kiro's docs require of a power
 * (powers/create, agent-plugins.org): plugin.json with $schema, name,
 * version, description, author.name and keywords; mcp.json with $schema and
 * stdio servers; skills/<name>/SKILL.md with a name that matches its folder
 * and a description. The last test runs the command in mcp.json after the
 * documented PATH step, in a temp folder.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { link } from '../../scripts/link-omni.ts';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const POWER = join(REPO, 'kiro', 'power-omni');
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const temp: string[] = [];
afterAll(() => {
  for (const dir of temp) rmSync(dir, { recursive: true, force: true });
});

const readJson = (file: string) => JSON.parse(readFileSync(join(POWER, file), 'utf8')) as Record<string, unknown>;

describe('plugin.json', () => {
  const plugin = readJson('plugin.json');
  it('has every required field', () => {
    expect(plugin.$schema).toBe('https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
    expect(plugin.name).toMatch(KEBAB);
    expect(plugin.version).toMatch(SEMVER);
    expect(typeof plugin.description).toBe('string');
    expect((plugin.description as string).length).toBeGreaterThan(20);
    expect(typeof (plugin.author as { name?: unknown }).name).toBe('string');
    const keywords = plugin.keywords as unknown[];
    expect(Array.isArray(keywords) && keywords.length > 0).toBe(true);
    expect(keywords.every((k) => typeof k === 'string' && k !== '')).toBe(true);
  });
  it('has the optional fields the task asks for', () => {
    expect(plugin.license).toBe('Apache-2.0');
    expect(String(plugin.repository)).toMatch(/^https:\/\/github\.com\//);
  });
  it('is the name Kiro namespaces its server under', () => {
    expect(plugin.name).toBe('omni');
  });
});

describe('mcp.json', () => {
  const mcp = readJson('mcp.json');
  const servers = mcp.mcpServers as Record<
    string,
    { type?: string; command?: string; args?: unknown; env?: Record<string, string> }
  >;
  it('has the schema and one stdio server that runs `omni mcp`', () => {
    expect(mcp.$schema).toBe('https://agent-plugins.org/schemas/1.0.0/mcp.schema.json');
    expect(Object.keys(servers)).toEqual(['omni']);
    const server = servers.omni;
    expect(server?.type).toBe('stdio');
    expect(server?.command).toBe('omni');
    expect(server?.args).toEqual(['mcp']);
  });
  it('holds no secret: env values, if any, are variable references', () => {
    for (const server of Object.values(servers)) {
      for (const value of Object.values(server.env ?? {})) expect(value).toMatch(/^\$\{[A-Z0-9_]+\}$/);
    }
  });
});

describe('skills', () => {
  const dirs = readdirSync(join(POWER, 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory());
  it('are the four the task names', () => {
    expect(dirs.map((d) => d.name).sort()).toEqual([
      'narrate-with-cues',
      'pick-a-theme',
      'render-and-check',
      'write-a-scene',
    ]);
  });
  for (const dir of dirs) {
    describe(dir.name, () => {
      const file = join(POWER, 'skills', dir.name, 'SKILL.md');
      const text = readFileSync(file, 'utf8');
      const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
      const field = (key: string) => new RegExp(`^${key}: (.+)$`, 'm').exec(front)?.[1];
      it('has frontmatter whose name is the folder name, and a description', () => {
        expect(field('name')).toBe(dir.name);
        expect(dir.name).toMatch(KEBAB);
        expect(dir.name.length).toBeLessThanOrEqual(64);
        const description = field('description') ?? '';
        expect(description.length).toBeGreaterThan(40);
        expect(description.length).toBeLessThanOrEqual(1024);
      });
      it('is short and points at `omni docs` pages that exist', () => {
        expect(text.split('\n').length).toBeLessThan(80);
        expect(text).toContain('omni docs');
        for (const m of text.matchAll(/omni docs ([a-z][a-z-]*)/g)) {
          expect(existsSync(join(REPO, 'docs', 'agents', `${m[1]}.md`)), `omni docs ${m[1]}`).toBe(true);
        }
      });
    });
  }
});

describe('the PATH step and `omni mcp`', () => {
  it('starts the server from the command in mcp.json once `omni` is linked', async () => {
    const bin = mkdtempSync(join(tmpdir(), 'omni-bin-'));
    const project = mkdtempSync(join(tmpdir(), 'omni-project-'));
    temp.push(bin, project);
    expect(link({ dir: bin, pathVar: bin }).onPath).toBe(true);
    const server = (readJson('mcp.json').mcpServers as Record<string, { command: string; args: string[] }>).omni;
    if (server === undefined) throw new Error('no omni server in mcp.json');
    const child = spawn(server.command, server.args, {
      cwd: project,
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, NODE_NO_WARNINGS: '1' },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const reply = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('omni mcp did not answer initialize in 20 s')), 20_000);
      let out = '';
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
        if (out.includes('\n')) {
          clearTimeout(timer);
          resolve(out);
        }
      });
      child.on('error', reject);
      const init = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } };
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: init })}\n`);
    });
    child.kill();
    const message = JSON.parse(reply.split('\n')[0] ?? '{}') as { result?: { serverInfo?: { name?: string } } };
    expect(message.result?.serverInfo?.name).toBe('omni');
  });
});
