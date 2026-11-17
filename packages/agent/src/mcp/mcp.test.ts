import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initProject } from '../commands/init.ts';
import { main } from '../index.ts';
import { createMcpServer } from './server.ts';
import { TOOL_NAMES, TOOLS } from './tools.ts';

const ROOT = fileURLToPath(new URL('../../../../out/test-agent-mcp/', import.meta.url));
const PROJECT = join(ROOT, 'project');
const BIN = fileURLToPath(new URL('../../bin/omni.ts', import.meta.url));
const FIXTURES = fileURLToPath(new URL('../../test/fixtures/', import.meta.url));

const TEN = [
  'omni_docs',
  'omni_exec',
  'omni_render',
  'omni_stills',
  'omni_sheet',
  'omni_check',
  'omni_inspect',
  'omni_voice',
  'omni_assets',
  'omni_project',
];

const GOOD_TS = `import { composition, rect, tween } from '@omni/core';
export default composition({
  id: 'exec-good', width: 320, height: 180, fps: 30, duration: 1,
  children: [rect({ id: 'box', x: 160, y: 90, width: tween(0, 120, { duration: 1 }), height: 60, fill: '#22c55e' })],
});
`;

const GOOD_JSON = JSON.stringify({
  id: 'exec-json',
  width: 320,
  height: 180,
  fps: 30,
  duration: 1,
  children: [{ type: 'rect', id: 'r', x: 160, y: 90, width: 100, height: 60, fill: '#fff' }],
});

type Reply = {
  isError?: boolean;
  content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[];
  structuredContent?: Record<string, unknown>;
};

async function connect(): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer({ project: PROJECT, run: main });
  await server.connect(b);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(a);
  return client;
}

const call = async (client: Client, name: string, args: Record<string, unknown> = {}): Promise<Reply> =>
  (await client.callTool({ name, arguments: args })) as unknown as Reply;

const leftover = (): number =>
  existsSync(join(PROJECT, '.omni', 'exec')) ? readdirSync(join(PROJECT, '.omni', 'exec')).length : 0;

const text = (reply: Reply): string =>
  reply.content.map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');

beforeAll(async () => {
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  await initProject(PROJECT, { force: false });
  writeFileSync(join(PROJECT, 'card.ts'), readFileSync(join(FIXTURES, 'card.ts'), 'utf8'));
  writeFileSync(join(PROJECT, 'chain.json'), readFileSync(join(FIXTURES, 'chain.json'), 'utf8'));
  mkdirSync(join(PROJECT, 'assets'), { recursive: true });
  writeFileSync(join(PROJECT, 'assets', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
});
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

describe('the tool list', () => {
  it('has exactly the ten tools of the design, each with a short description and a JSON input schema', () => {
    expect(TOOL_NAMES).toEqual(TEN);
    for (const tool of TOOLS) {
      expect(tool.description.length, tool.name).toBeLessThan(330);
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.inputSchema.additionalProperties).toBe(false);
      expect(JSON.parse(JSON.stringify(tool.inputSchema))).toEqual(tool.inputSchema);
    }
  });

  it('is what a client sees over the protocol', async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(TEN);
    for (const tool of tools) {
      expect(tool.description).toBeTruthy();
      expect(tool.inputSchema.type).toBe('object');
    }
    expect(client.getInstructions()).toContain('omni_docs');
    await client.close();
  });

  it('is printed by `omni mcp --tools`, which exits instead of serving', async () => {
    let out = '';
    const io = {
      cwd: PROJECT,
      isTTY: false,
      stdout: (t: string) => {
        out += t;
      },
      stderr: () => {},
    };
    expect(await main(['mcp', '--tools', '--json'], io)).toBe(0);
    expect((JSON.parse(out) as { tools: { name: string }[] }).tools.map((t) => t.name)).toEqual(TEN);
  });

  it('requires confirm: true on omni_voice, and nothing else spends money', () => {
    const voice = TOOLS.find((t) => t.name === 'omni_voice');
    expect(voice?.inputSchema.required).toContain('confirm');
    expect(voice?.confirm).toBeTypeOf('function');
    expect(TOOLS.filter((t) => t.confirm !== undefined).map((t) => t.name)).toEqual(['omni_voice']);
  });
});

describe('omni_docs', () => {
  it('returns the index by default, a topic on request, and an error entry for a code', async () => {
    const client = await connect();
    const index = await call(client, 'omni_docs');
    expect(index.isError).toBeUndefined();
    expect(text(index)).toContain('# Omni topic docs for agents');
    const render = await call(client, 'omni_docs', { topic: 'render' });
    expect(text(render)).toContain('# @omni/render');
    expect(render.structuredContent).toMatchObject({ topic: 'render', file: 'render.md' });
    const code = await call(client, 'omni_docs', { topic: 'OMNI_CORE_BAD_ID' });
    expect(text(code)).toMatch(/^### OMNI_CORE_BAD_ID/);
    const unknown = await call(client, 'omni_docs', { topic: 'nope' });
    expect(unknown.isError).toBe(true);
    expect(text(unknown)).toContain('OMNI_AGENT_UNKNOWN_TOPIC');
    await client.close();
  });
});

describe('omni_exec', () => {
  it('runs a valid TS scene and a valid JSON scene in the worker, and returns the check summary', async () => {
    const client = await connect();
    const ts = await call(client, 'omni_exec', { code: GOOD_TS });
    expect(ts.isError).toBeUndefined();
    expect(ts.structuredContent).toMatchObject({
      ok: true,
      kind: 'ts',
      problems: [],
      summary: { id: 'exec-good', nodes: 2, frames: 30 },
    });
    expect(text(ts)).toContain('ok: exec-good, 2 nodes');
    const json = await call(client, 'omni_exec', { code: GOOD_JSON, language: 'json' });
    expect(json.structuredContent).toMatchObject({ ok: true, kind: 'json', summary: { id: 'exec-json' } });
    // The temporary scene files are removed after each run.
    expect(leftover()).toBe(0);
    await client.close();
  });

  it('returns compile errors for broken scenes, from the engine, with the paths and hints', async () => {
    const client = await connect();
    const dup = await call(client, 'omni_exec', {
      code: GOOD_TS.replace("id: 'box'", "id: 'dup'").replace(
        'children: [',
        "children: [rect({ id: 'dup', width: 1, height: 1 }), ",
      ),
    });
    expect(dup.structuredContent).toMatchObject({ ok: false });
    expect((dup.structuredContent?.problems as { code: string; stage: string }[] | undefined)?.[0]).toMatchObject({
      stage: 'compile',
      code: 'OMNI_CORE_DUPLICATE_ID',
    });
    expect(text(dup)).toContain('error OMNI_CORE_DUPLICATE_ID');
    const syntax = await call(client, 'omni_exec', { code: 'export default composition({' });
    expect(syntax.structuredContent).toMatchObject({ ok: false });
    expect(text(syntax)).toContain('error ');
    expect(text(syntax)).not.toContain('.omni/exec');
    const json = await call(client, 'omni_exec', {
      code: JSON.stringify({
        id: 'bad',
        width: 10,
        height: 10,
        fps: 30,
        duration: 1,
        children: [{ type: 'rect', fil: '#fff' }],
      }),
      language: 'json',
    });
    expect(json.structuredContent).toMatchObject({ ok: false });
    expect(text(json)).toContain('OMNI_SCENE_UNKNOWN_PROP at children[0].fil');
    await client.close();
  });

  it('runs a scene file of the project', async () => {
    const client = await connect();
    const result = await call(client, 'omni_exec', { path: 'card.ts' });
    expect(result.structuredContent).toMatchObject({ ok: true, path: 'card.ts', summary: { id: 'card' } });
    const missing = await call(client, 'omni_exec', { path: 'nope.ts' });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toContain('OMNI_AGENT_BAD_SOURCE');
    const both = await call(client, 'omni_exec', { path: 'card.ts', code: GOOD_TS });
    expect(both.isError).toBe(true);
    await client.close();
  });

  it('stops a scene that never ends, and one that uses too much memory', async () => {
    const client = await connect();
    const loop = await call(client, 'omni_exec', {
      code: `import { composition } from '@omni/core';\nwhile (true) {}\nexport default composition({ id: 'x', width: 10, height: 10, fps: 30, duration: 1 });\n`,
      timeoutMs: 1500,
    });
    expect(loop.isError).toBe(true);
    expect(text(loop)).toContain('OMNI_AGENT_EXEC_TIMEOUT');
    const memory = await call(client, 'omni_exec', {
      code: `const keep: number[][] = [];\nfor (;;) keep.push(new Array(1_000_000).fill(1));\n`,
      memoryMb: 128,
      timeoutMs: 20000,
    });
    expect(memory.isError).toBe(true);
    expect(text(memory)).toContain('OMNI_AGENT_EXEC_LIMIT');
    await client.close();
  });

  it('gives the scene no credentials, and returns what it printed', async () => {
    process.env.OMNI_TEST_SECRET = 'hunter2';
    try {
      const client = await connect();
      const result = await call(client, 'omni_exec', {
        code: `console.log('secret=' + String(process.env.OMNI_TEST_SECRET));\n${GOOD_TS}`,
      });
      expect(result.structuredContent?.logs).toContain('secret=undefined');
      expect(text(result)).not.toContain('hunter2');
      await client.close();
    } finally {
      delete process.env.OMNI_TEST_SECRET;
    }
  });
});

describe('the reading tools', () => {
  it('omni_check reports problems and says ok for a good scene', async () => {
    const client = await connect();
    const ok = await call(client, 'omni_check', { scene: 'card.ts' });
    expect(ok.structuredContent).toMatchObject({ ok: true });
    expect(text(ok)).toMatch(/^ok: card, 3 nodes/);
    writeFileSync(join(PROJECT, 'glyphs.json'), readFileSync(join(FIXTURES, 'glyphs.json'), 'utf8'));
    const bad = await call(client, 'omni_check', { scene: 'glyphs.json' });
    expect(bad.structuredContent).toMatchObject({ ok: false });
    expect(text(bad)).toContain('OMNI_TEXT_MISSING_GLYPH');
    await client.close();
  });

  it('omni_inspect prints the tree, a subtree, and explains one node', async () => {
    const client = await connect();
    const tree = await call(client, 'omni_inspect', { scene: 'chain.json', at: 2 });
    expect(text(tree)).toContain('inner rect pos=(200,180)');
    expect(text(tree)).toContain('[hidden: visible is false]');
    expect(tree.structuredContent).toMatchObject({ frame: 60, id: 'chain' });
    const why = await call(client, 'omni_inspect', { scene: 'chain.json', at: 0.5, id: 'inner' });
    expect(text(why)).toContain('not drawn: outer is outside its window [1, 3)');
    const under = await call(client, 'omni_inspect', { scene: 'chain.json', at: 2, under: 'outer', depth: 0 });
    expect(text(under)).toContain('outer group');
    const unknown = await call(client, 'omni_inspect', { scene: 'chain.json', id: 'nope' });
    expect(unknown.isError).toBe(true);
    expect(text(unknown)).toContain('OMNI_AGENT_UNKNOWN_NODE');
    await client.close();
  });

  it('omni_assets lists themes, fonts, sounds, formats and the project files', async () => {
    const client = await connect();
    const all = await call(client, 'omni_assets');
    const data = all.structuredContent as {
      themes: { id: string }[];
      fonts: unknown[];
      sounds: string[];
      formats: { id: string }[];
      files: string[];
    };
    expect(data.themes.map((t) => t.id)).toContain('clay');
    expect(data.fonts.length).toBeGreaterThanOrEqual(15);
    expect(data.sounds).toContain('whoosh');
    expect(data.formats.map((f) => f.id)).toContain('9:16-1080p30');
    expect(data.files).toEqual(['assets/logo.svg']);
    const themes = await call(client, 'omni_assets', { kind: 'themes' });
    expect(Object.keys(themes.structuredContent ?? {})).toEqual(['themes']);
    await client.close();
  });

  it('omni_project describes the project', async () => {
    const client = await connect();
    const project = await call(client, 'omni_project');
    const data = project.structuredContent as {
      root: string;
      name: string;
      scenes: { path: string; kind: string }[];
      packages: string[];
    };
    expect(data.root).toBe(PROJECT);
    expect(data.name).toBe('project');
    expect(data.scenes).toEqual(
      expect.arrayContaining([
        { path: 'scene.ts', kind: 'ts' },
        { path: 'card.ts', kind: 'ts' },
        { path: 'chain.json', kind: 'json' },
      ]),
    );
    expect(data.packages).toEqual(['@omni/core', '@omni/text', '@omni/themes']);
    await client.close();
  });
});

describe('the writing tools', () => {
  it('omni_stills writes PNGs and returns them as images', async () => {
    const client = await connect();
    const result = await call(client, 'omni_stills', { scene: 'card.ts', at: [0, 0.5], width: 160 });
    expect(result.isError).toBeUndefined();
    expect(result.content.filter((c) => c.type === 'image')).toHaveLength(2);
    const stills = result.structuredContent?.stills as { path: string; width: number }[];
    expect(stills.map((s) => s.path)).toEqual(['out/stills/card-00000.png', 'out/stills/card-00015.png']);
    expect(stills[0]?.width).toBe(160);
    expect(existsSync(join(PROJECT, 'out/stills/card-00015.png'))).toBe(true);
    const quiet = await call(client, 'omni_stills', {
      scene: 'card.ts',
      at: [0.2],
      inline: false,
      output: 'out/quiet',
    });
    expect(quiet.content.every((c) => c.type === 'text')).toBe(true);
    await client.close();
  });

  it('omni_sheet makes a labeled sheet of a scene', async () => {
    const client = await connect();
    const result = await call(client, 'omni_sheet', { source: 'card.ts', frames: 4, cols: 2, width: 160 });
    expect(result.content.filter((c) => c.type === 'image')).toHaveLength(1);
    expect(result.structuredContent).toMatchObject({ path: 'out/sheet.png', cols: 2, rows: 2, kind: 'scene' });
    expect(existsSync(join(PROJECT, 'out/sheet.png'))).toBe(true);
    await client.close();
  });

  it('omni_render writes a short render and reports it', async () => {
    const client = await connect();
    const result = await call(client, 'omni_render', { scene: 'card.ts', frames: '0-8' });
    expect(result.isError, text(result)).toBeUndefined();
    expect(text(result)).toContain('Rendered out/card.mp4');
    expect(text(result)).toContain('9 frames, 320x180');
    expect(existsSync(join(PROJECT, 'out/card.mp4'))).toBe(true);
    const bad = await call(client, 'omni_render', { scene: 'card.ts', preset: '1:1-1080p30' });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toContain('OMNI_RENDER_BAD_PRESET');
    await client.close();
  });
});

describe('the cost preview over MCP', () => {
  it('omni_render stops above the render-time limit with the estimate, and goes on with confirm: true', async () => {
    process.env.OMNI_MAX_RENDER_MINUTES = '0.0001';
    try {
      const client = await connect();
      const output = 'out/limited.mp4';
      const stopped = await call(client, 'omni_render', { scene: 'card.ts', output });
      expect(stopped.isError).toBe(true);
      expect(text(stopped)).toContain('OMNI_AGENT_COST');
      expect(text(stopped)).toContain('30 frames at 320x180');
      expect(text(stopped)).toContain('confirm: true');
      expect(existsSync(join(PROJECT, output))).toBe(false);
      const went = await call(client, 'omni_render', { scene: 'card.ts', output, confirm: true });
      expect(went.isError, text(went)).toBeUndefined();
      expect(went.structuredContent).toMatchObject({ frames: 30, estimate: { step: 'render' } });
      expect(existsSync(join(PROJECT, output))).toBe(true);
      await client.close();
    } finally {
      delete process.env.OMNI_MAX_RENDER_MINUTES;
    }
  });

  it('omni_render with diskCache reuses the chunks of the first render', async () => {
    const client = await connect();
    const first = await call(client, 'omni_render', { scene: 'card.ts', output: 'out/cached-a.mp4', diskCache: true });
    expect(first.isError, text(first)).toBeUndefined();
    expect(first.structuredContent).toMatchObject({ chunkCache: { chunks: 1, misses: 1 } });
    const second = await call(client, 'omni_render', { scene: 'card.ts', output: 'out/cached-b.mp4', diskCache: true });
    expect(second.structuredContent).toMatchObject({ chunkCache: { hits: 1, misses: 0 } });
    expect(
      readFileSync(join(PROJECT, 'out/cached-a.mp4')).equals(readFileSync(join(PROJECT, 'out/cached-b.mp4'))),
    ).toBe(true);
    await client.close();
  });

  it('omni_voice carries the estimate of what it narrated', async () => {
    const client = await connect();
    const result = await call(client, 'omni_voice', {
      script: 'One short line.',
      output: 'assets/estimated.wav',
      provider: 'fake',
      confirm: true,
    });
    expect(result.isError, text(result)).toBeUndefined();
    expect(result.structuredContent).toMatchObject({ estimate: { step: 'voice', usd: 0, speech: { requests: 1 } } });
    await client.close();
  });
});

describe('omni_voice', () => {
  it('refuses without confirm: true, whatever the provider, and writes nothing', async () => {
    const client = await connect();
    for (const provider of [undefined, 'fake', 'neurawaves']) {
      const args = {
        script: 'Hello {show dot}there.',
        output: 'assets/refused.wav',
        ...(provider === undefined ? {} : { provider }),
      };
      const refused = await call(client, 'omni_voice', args);
      expect(refused.isError, String(provider)).toBe(true);
      expect(text(refused)).toContain('OMNI_AGENT_CONFIRM');
      expect(text(refused)).toContain('confirm: true');
      const no = await call(client, 'omni_voice', { ...args, confirm: false });
      expect(text(no)).toContain('OMNI_AGENT_CONFIRM');
    }
    expect(text(await call(client, 'omni_voice', { script: 'x', output: 'a.wav', provider: 'neurawaves' }))).toContain(
      'credits',
    );
    expect(existsSync(join(PROJECT, 'assets', 'refused.wav'))).toBe(false);
    await client.close();
  });

  it('narrates with the fake provider when confirmed, and keeps the paths inside the project', async () => {
    const client = await connect();
    const result = await call(client, 'omni_voice', {
      script: 'Every shape starts from a {show dot}point. {pause 0.3}Two dots draw a {show line}line.',
      output: 'assets/voice.wav',
      provider: 'fake',
      confirm: true,
    });
    expect(result.isError, text(result)).toBeUndefined();
    expect(result.structuredContent).toMatchObject({
      wav: 'assets/voice.wav',
      json: 'assets/voice.json',
      provider: 'fake',
    });
    expect(existsSync(join(PROJECT, 'assets/voice.wav'))).toBe(true);
    expect(existsSync(join(PROJECT, 'assets/voice.json'))).toBe(true);
    expect(existsSync(join(PROJECT, '.omni', 'voice', `script-${process.pid}.txt`))).toBe(false);
    const outside = await call(client, 'omni_voice', {
      script: 'Hi.',
      output: '../escape.wav',
      provider: 'fake',
      confirm: true,
    });
    expect(outside.isError).toBe(true);
    expect(text(outside)).toContain('OMNI_AGENT_PROJECT_PATH');
    await client.close();
  });
});

describe('arguments and paths', () => {
  it('reports every wrong argument, and an unknown tool, as an error result', async () => {
    const client = await connect();
    const bad = await call(client, 'omni_stills', { scene: '', at: [-1], extra: 1 });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toContain('OMNI_AGENT_USAGE');
    expect(text(bad)).toContain('scene: must not be empty');
    expect(text(bad)).toContain('at[0]: must be at least 0');
    expect(text(bad)).toContain('extra: is not a known property');
    const missing = await call(client, 'omni_check', {});
    expect(text(missing)).toContain('scene: is required');
    const unknown = await call(client, 'omni_nope');
    expect(unknown.isError).toBe(true);
    expect(text(unknown)).toContain('Tools: omni_docs');
    await client.close();
  });

  it('never reads or writes outside the project', async () => {
    const client = await connect();
    for (const [name, args] of [
      ['omni_check', { scene: '../outside.ts' }],
      ['omni_check', { scene: '/etc/passwd.ts' }],
      ['omni_inspect', { scene: '../../x.json' }],
      ['omni_stills', { scene: 'card.ts', at: [0], output: '../out' }],
      ['omni_render', { scene: 'card.ts', output: '../../out.mp4' }],
      ['omni_exec', { path: '../outside.ts' }],
    ] as const) {
      const reply = await call(client, name, args);
      expect(reply.isError, name).toBe(true);
      expect(text(reply), name).toContain('OMNI_AGENT_PROJECT_PATH');
    }
    await client.close();
  });
});

describe('over stdio', () => {
  it('serves the ten tools to a client that spawns `omni mcp`', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [BIN, 'mcp', '--project', PROJECT],
      env: { ...(process.env as Record<string, string>), NODE_NO_WARNINGS: '1' },
      stderr: 'pipe',
    });
    const client = new Client({ name: 'stdio-test', version: '0' });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toEqual(TEN);
      const docs = await call(client, 'omni_docs');
      expect(text(docs)).toContain('# Omni topic docs for agents');
      const good = await call(client, 'omni_exec', { code: GOOD_TS });
      expect(good.structuredContent).toMatchObject({ ok: true, summary: { id: 'exec-good' } });
      const broken = await call(client, 'omni_exec', { code: GOOD_TS.replace('fps: 30', 'fps: -3') });
      expect(broken.structuredContent).toMatchObject({ ok: false });
      expect(text(broken)).toContain('error ');
      const inspect = await call(client, 'omni_inspect', { scene: 'card.ts', at: 0.5 });
      expect(text(inspect)).toContain('scene card: 320x180 @ 30 fps, 1 s');
      expect(text(inspect)).toContain('t=0.5 s (frame 15)');
    } finally {
      await client.close();
    }
  });
});
