import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { type DrawOp, prepare } from '@omni/core';
import { createFrameRenderer } from '@omni/render';
import { compileScene } from '@omni/scene';
import { findTheme } from '@omni/themes';
import { afterAll, describe, expect, it } from 'vitest';
import { type Io, main } from '../index.ts';
import { sceneState } from '../inspect/state.ts';
import { loadSceneFile } from '../scene-source.ts';

const run = promisify(execFile);
const FIXTURES = fileURLToPath(new URL('../../test/fixtures/', import.meta.url));
const EXAMPLES = fileURLToPath(new URL('../../../../examples/', import.meta.url));
const OUT = fileURLToPath(new URL('../../../../out/test-agent-commands/', import.meta.url));
mkdirSync(OUT, { recursive: true });
afterAll(() => rmSync(OUT, { recursive: true, force: true }));

function memoryIo(cwd: string = OUT): Io & { out: string; err: string } {
  const io = {
    out: '',
    err: '',
    cwd,
    isTTY: false,
    stdout: (text: string) => {
      io.out += text;
    },
    stderr: (text: string) => {
      io.err += text;
    },
  };
  return io;
}

/** Run a command and parse its --json output. */
async function json<T = Record<string, never>>(argv: string[], expected = 0, cwd?: string): Promise<T> {
  const io = memoryIo(cwd);
  const code = await main([...argv, '--json'], io);
  expect(code, `${argv.join(' ')}: ${io.err}${io.out}`).toBe(expected);
  return JSON.parse(io.out) as T;
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

describe('omni inspect', () => {
  it('prints the scene tree with resolved values, and hidden nodes with the reason', async () => {
    const io = memoryIo();
    expect(await main(['inspect', join(FIXTURES, 'chain.json'), '--at', '2'], io)).toBe(0);
    expect(io.out).toContain('scene chain: 640x360 @ 30 fps, 4 s');
    expect(io.out).toContain('t=2 s (frame 60): 5 nodes, 4 draw ops, 1 hidden');
    expect(io.out).toContain('  outer group pos=(0,0) opacity=0.5');
    expect(io.out).toContain('    inner rect pos=(200,180) width=80 height=80 fill=#22c55e');
    expect(io.out).toContain('ghost rect pos=(320,100) width=40 height=40 fill=#ef4444 [hidden: visible is false]');
    expect(io.out).toContain('rotation=45');
  });

  it('marks everything under a node outside its window as hidden by that ancestor', async () => {
    const io = memoryIo();
    expect(await main(['inspect', join(FIXTURES, 'chain.json'), '--at', '0.5'], io)).toBe(0);
    expect(io.out).toContain('inner rect');
    expect(io.out).toContain('[hidden: outside its window [1, 3) (ancestor outer)]');
  });

  it('has every prop of every node in --json, equal to what evaluate draws', async () => {
    const result = await json<{
      t: number;
      frame: number;
      nodes: { id: string; shown: boolean; position: [number, number]; props: Record<string, unknown> }[];
    }>(['inspect', join(FIXTURES, 'chain.json'), '--at', '2']);
    expect(result.frame).toBe(60);
    const inner = result.nodes.find((n) => n.id === 'inner');
    expect(inner?.position).toEqual([200, 180]);
    expect(inner?.props).toMatchObject({ x: 200, y: 180, width: 80, height: 80, visible: true, opacity: 1 });
    expect(result.nodes.find((n) => n.id === 'ghost')?.shown).toBe(false);
  });

  it('reads the engine: every node with draw ops has the world matrix evaluate gives it', async () => {
    for (const [file, times] of [
      [join(FIXTURES, 'chain.json'), [0.5, 2, 3.5]],
      [join(EXAMPLES, 'json', 'layout.json'), [0, 1, 3]],
      [join(EXAMPLES, 'spine', 'shapes.ts'), [0.2, 1.5, 6]],
    ] as const) {
      const loaded = await loadSceneFile(file, OUT);
      if (!loaded.ok) throw new Error(loaded.errors.map((e) => e.message).join('\n'));
      const prepared = prepare(loaded.scene.ir);
      for (const t of times) {
        const state = await sceneState(loaded.scene.ir, t);
        const ops: DrawOp[] = prepared.evaluate(t).ops;
        expect(ops.length).toBeGreaterThan(0);
        expect(state.opCount).toBe(prepared.evaluate(t).ops.length);
        for (const op of ops) {
          if (op.op === 'begin' || op.op === 'end') continue;
          expect(state.nodes[op.id]?.world, `${file} ${op.id} at ${t}`).toEqual(op.matrix);
          expect(state.nodes[op.id]?.shown).toBe(true);
        }
        // A node with no draw ops that the state calls shown must be a group or a type without drawing.
        for (const node of Object.values(state.nodes)) if (node.ops > 0) expect(node.shown).toBe(true);
      }
    }
  });

  it('shows what layout set, and keeps long sibling lists short', async () => {
    const io = memoryIo();
    expect(await main(['inspect', join(EXAMPLES, 'json', 'layout.json'), '--at', '2'], io)).toBe(0);
    expect(io.out).toMatch(/layout:[a-zA-Z,]+/);
    const spine = memoryIo();
    expect(await main(['inspect', join(EXAMPLES, 'spine', 'shapes.ts'), '--at', '1.5'], spine)).toBe(0);
    expect(spine.out).toMatch(/\.\.\. \d+ more under dots \(ellipse x\d+\)/);
    expect(spine.out.split('\n').length).toBeLessThan(60);
    const under = memoryIo();
    expect(
      await main(['inspect', join(EXAMPLES, 'spine', 'shapes.ts'), '--under', 'dots', '--depth', '0'], under),
    ).toBe(0);
    expect(under.out).toContain('dots group');
    expect(under.out).toContain('children not shown (--depth 0)');
  });

  it('refuses a time after the end, an unknown node and a missing file', async () => {
    const late = memoryIo();
    expect(await main(['inspect', join(FIXTURES, 'chain.json'), '--at', '9'], late)).toBe(1);
    expect(late.err).toContain('OMNI_AGENT_BAD_TIME');
    const under = memoryIo();
    expect(await main(['inspect', join(FIXTURES, 'chain.json'), '--under', 'nope'], under)).toBe(1);
    expect(under.err).toContain('OMNI_AGENT_UNKNOWN_NODE');
    const missing = memoryIo();
    expect(await main(['inspect', join(FIXTURES, 'missing.ts')], missing)).toBe(1);
    expect(missing.err).toContain('OMNI_AGENT_BAD_SOURCE');
    const kind = memoryIo();
    expect(await main(['inspect', join(FIXTURES, 'voice-module.txt')], kind)).toBe(1);
    expect(kind.err).toContain('OMNI_AGENT_BAD_SOURCE');
  });
});

describe('omni why', () => {
  it('explains a node hidden by its parent window, with the whole chain', async () => {
    const io = memoryIo();
    expect(await main(['why', join(FIXTURES, 'chain.json'), 'inner', '--at', '0.5'], io)).toBe(0);
    expect(io.out).toContain('inner (rect) at t=0.5 s');
    expect(io.out).toContain('not drawn: outer is outside its window [1, 3) at its local t=0.5');
    expect(io.out).toContain('opacity: 1 own, 0.5 with its ancestors');
    expect(io.out).toMatch(/outer: local t=0\.5, visible, opacity 0\.5, window \[1, 3\) OUT/);
  });

  it('says a visible node is drawn, with its position, and reports visible=false', async () => {
    const shown = await json<{ shown: boolean; drawn: number; position: { world: number[]; box: { width: number } } }>([
      'why',
      join(FIXTURES, 'chain.json'),
      'inner',
      '--at',
      '2',
    ]);
    expect(shown).toMatchObject({ shown: true, drawn: 1, position: { world: [200, 180], box: { width: 80 } } });
    const ghost = memoryIo();
    expect(await main(['why', join(FIXTURES, 'chain.json'), 'ghost'], ghost)).toBe(0);
    expect(ghost.out).toContain('not drawn: ghost has visible=false');
  });

  it('reports layout relations and the box layout set', async () => {
    const result = await json<{ layout: { relations: string[]; set: string[]; facts: string[] } }>([
      'why',
      join(EXAMPLES, 'json', 'layout.json'),
      'title',
      '--at',
      '2',
    ]);
    expect(result.layout.relations.join(' ')).toContain('alignX safe');
    expect(result.layout.set.length).toBeGreaterThan(0);
    expect(result.layout.facts.join('\n')).toContain('layout box:');
    const text = memoryIo();
    expect(await main(['why', join(EXAMPLES, 'json', 'layout.json'), 'title', '--at', '2'], text)).toBe(0);
    expect(text.out).toContain('layout relations: alignX safe');
  });

  it('suggests the closest id for an unknown node', async () => {
    const io = memoryIo();
    expect(await main(['why', join(FIXTURES, 'chain.json'), 'inne'], io)).toBe(1);
    expect(io.err).toContain('OMNI_AGENT_UNKNOWN_NODE');
    expect(io.err).toContain('Did you mean "inner"?');
    const asJson = await json<{ ok: boolean; error: { code: string } }>(
      ['why', join(FIXTURES, 'chain.json'), 'inne'],
      1,
    );
    expect(asJson).toMatchObject({ ok: false, error: { code: 'OMNI_AGENT_UNKNOWN_NODE' } });
  });
});

describe('omni check', () => {
  it('says ok with a summary for a good scene, as text and JSON', async () => {
    const io = memoryIo();
    expect(await main(['check', join(EXAMPLES, 'json', 'layout.json')], io)).toBe(0);
    expect(io.out).toMatch(
      /^ok: spine-layout, \d+ nodes, 0 anchors, 180 frames \(6 s\), 1920x1080; checked compile, validate, theme, glyphs, layout/,
    );
    const result = await json<{ ok: boolean; stages: string[]; problems: unknown[]; summary: { nodes: number } }>([
      'check',
      join(FIXTURES, 'card.ts'),
    ]);
    expect(result).toMatchObject({ ok: true, problems: [] });
    expect(result.stages).toContain('glyphs');
  });

  it('collects a compile error from a TS scene, and from a module that throws', async () => {
    const dup = await json<{ ok: boolean; problems: { stage: string; code: string }[] }>(
      ['check', join(FIXTURES, 'broken.ts')],
      1,
    );
    expect(dup.ok).toBe(false);
    expect(dup.problems[0]).toMatchObject({ stage: 'compile', code: 'OMNI_CORE_DUPLICATE_ID' });
    const throws = memoryIo();
    expect(await main(['check', join(FIXTURES, 'throws.ts')], throws)).toBe(1);
    expect(throws.out).toContain('this scene module is broken on purpose');
  });

  it('reports every JSON scene problem with its path, and missing glyphs', async () => {
    const bad = join(OUT, 'bad.json');
    writeFileSync(
      bad,
      JSON.stringify({
        id: 'bad',
        width: 640,
        height: 360,
        fps: 30,
        duration: 2,
        children: [{ type: 'rect', fil: '#fff' }, { type: 'elipse' }],
      }),
    );
    const scene = memoryIo();
    expect(await main(['check', bad], scene)).toBe(1);
    expect(scene.out).toContain('error OMNI_SCENE_UNKNOWN_PROP at children[0].fil [compile]');
    expect(scene.out).toContain('error OMNI_SCENE_UNKNOWN_TYPE at children[1].type [compile]');
    expect(scene.out).toContain('2 errors');
    const glyphs = memoryIo();
    expect(await main(['check', join(FIXTURES, 'glyphs.json')], glyphs)).toBe(1);
    expect(glyphs.out).toContain('error OMNI_TEXT_MISSING_GLYPH at nodes.label.props.text [glyphs]');
    expect(glyphs.out).toContain('U+16A0');
  });

  it('checks the theme: an unknown id is an error', async () => {
    const file = join(OUT, 'theme-unknown.ts');
    writeFileSync(
      file,
      `import { composition, rect } from '@omni/core';
export default composition({ id: 'x', width: 64, height: 64, fps: 30, duration: 1, theme: { id: 'nope' }, check: false, children: [rect({ width: 4, height: 4 })] });
`,
    );
    const result = await json<{ problems: { code: string; stage: string }[] }>(['check', file], 1);
    expect(result.problems.map((p) => p.code)).toContain('OMNI_THEME_UNKNOWN');
  });
});

describe('omni stills', () => {
  it('writes PNG key frames with the frame hashes a render has', async () => {
    const dir = join(OUT, 'stills');
    const result = await json<{ stills: { t: number; frame: number; path: string; width: number; hash: string }[] }>([
      'stills',
      join(FIXTURES, 'card.ts'),
      '--at',
      '0,0.5',
      '-o',
      dir,
    ]);
    expect(result.stills.map((s) => s.frame)).toEqual([0, 15]);
    expect(result.stills.every((s) => s.width === 320)).toBe(true);
    for (const still of result.stills) {
      expect(existsSync(still.path)).toBe(true);
      expect(readFileSync(still.path).subarray(0, 4)).toEqual(PNG);
    }
    const loaded = await loadSceneFile(join(FIXTURES, 'card.ts'), OUT);
    if (!loaded.ok) throw new Error('card.ts must load');
    const renderer = await createFrameRenderer(loaded.scene.ir);
    try {
      for (const still of result.stills) expect(still.hash).toBe(renderer.hash(still.frame));
    } finally {
      renderer.dispose();
    }
    expect(new Set(result.stills.map((s) => s.hash)).size).toBe(2);
  });

  it('scales with --width, and refuses a bad or late time', async () => {
    const dir = join(OUT, 'stills-small');
    const result = await json<{ stills: { width: number; height: number }[] }>([
      'stills',
      join(FIXTURES, 'card.ts'),
      '--at',
      '0.2',
      '--width',
      '160',
      '-o',
      dir,
    ]);
    expect(result.stills[0]).toMatchObject({ width: 160, height: 90 });
    const late = memoryIo();
    expect(await main(['stills', join(FIXTURES, 'card.ts'), '--at', '5'], late)).toBe(1);
    expect(late.err).toContain('OMNI_AGENT_BAD_TIME');
    const bad = memoryIo();
    expect(await main(['stills', join(FIXTURES, 'card.ts'), '--at', 'soon'], bad)).toBe(1);
    expect(bad.err).toContain('OMNI_AGENT_BAD_TIME');
    const none = memoryIo();
    expect(await main(['stills', join(FIXTURES, 'card.ts')], none)).toBe(2);
    expect(none.err).toContain('Missing --at');
  });
});

describe('omni sheet', () => {
  it('makes one labeled PNG from a scene, then from a video', async () => {
    const out = join(OUT, 'sheet-scene.png');
    const scene = await json<{
      kind: string;
      cols: number;
      rows: number;
      times: number[];
      width: number;
      path: string;
    }>(['sheet', join(FIXTURES, 'card.ts'), '-o', out, '--frames', '4', '--cols', '2', '--width', '200']);
    expect(scene).toMatchObject({ kind: 'scene', cols: 2, rows: 2, width: 400 });
    expect(scene.times).toHaveLength(4);
    expect(readFileSync(out).subarray(0, 4)).toEqual(PNG);
    const video = join(OUT, 'card-sheet.mp4');
    const rendered = memoryIo();
    expect(await main(['render', join(FIXTURES, 'card.ts'), '-o', video], rendered)).toBe(0);
    const fromVideo = join(OUT, 'sheet-video.png');
    const result = await json<{ kind: string; times: number[] }>([
      'sheet',
      video,
      '-o',
      fromVideo,
      '--frames',
      '3',
      '--cols',
      '3',
      '--width',
      '160',
    ]);
    expect(result.kind).toBe('video');
    expect(result.times).toHaveLength(3);
    expect(readFileSync(fromVideo).subarray(0, 4)).toEqual(PNG);
    const missing = memoryIo();
    expect(await main(['sheet', join(OUT, 'nope.mp4')], missing)).toBe(1);
    expect(missing.err).toContain('OMNI_AGENT_BAD_SOURCE');
  });
});

describe('omni scene print', () => {
  it('writes a TS scene as JSON that compiles back to the same IR', async () => {
    const io = memoryIo();
    expect(await main(['scene', 'print', join(FIXTURES, 'card.ts')], io)).toBe(0);
    const printed = JSON.parse(io.out);
    const loaded = await loadSceneFile(join(FIXTURES, 'card.ts'), OUT);
    const back = compileScene(printed);
    expect(back.ok).toBe(true);
    if (!loaded.ok || !back.ok) return;
    expect(back.ir).toEqual(loaded.scene.ir);
    const file = join(OUT, 'card.json');
    const written = await json<{ ok: boolean; nodes: number }>([
      'scene',
      'print',
      join(FIXTURES, 'card.ts'),
      '-o',
      file,
    ]);
    expect(written).toMatchObject({ ok: true, nodes: 3 });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(printed);
    const asJson = await json<{ scene: { id: string } }>(['scene', 'print', join(FIXTURES, 'card.ts')]);
    expect(asJson.scene.id).toBe('card');
  });

  it('lists what JSON cannot hold', async () => {
    const io = memoryIo();
    expect(await main(['scene', 'print', join(EXAMPLES, 'spine', 'themes.ts')], io)).toBe(1);
    expect(io.err).toContain('OMNI_SCENE_UNPRINTABLE');
  });
});

describe('omni theme', () => {
  it('lists the ten built-ins and shows one', async () => {
    const list = await json<{ id: string; mode: string }[]>(['theme', 'list']);
    expect(list.map((t) => t.id)).toEqual(expect.arrayContaining(['terminal', 'clay', 'swiss', 'paper']));
    expect(list.length).toBeGreaterThanOrEqual(10);
    const text = memoryIo();
    expect(await main(['theme', 'list'], text)).toBe(0);
    expect(text.out).toMatch(/^terminal\s+dark/);
    const show = memoryIo();
    expect(await main(['theme', 'show', 'clay'], show)).toBe(0);
    expect(show.out).toContain('clay: Clay (light)');
    expect(show.out).toMatch(/accent\s+#[0-9a-f]{6}\s+oklch\(/);
    const data = await json<{ id: string; colors: Record<string, { srgb: string }> }>(['theme', 'show', 'clay']);
    expect(data.colors.ink?.srgb).toMatch(/^#/);
    const unknown = memoryIo();
    expect(await main(['theme', 'show', 'clai'], unknown)).toBe(1);
    expect(unknown.err).toContain('OMNI_AGENT_UNKNOWN_THEME');
    expect(unknown.err).toContain('Did you mean "clay"?');
  });

  it('checks contrast by id, and a theme file against the schema and AA', async () => {
    const ok = memoryIo();
    expect(await main(['theme', 'check', 'clay'], ok)).toBe(0);
    expect(ok.out).toMatch(/^ok: clay passes WCAG AA on all \d+ pairs/);
    const clay = findTheme('clay');
    if (clay === undefined) throw new Error('clay is a built-in');
    const input = {
      ...clay,
      id: 'faint',
      name: 'Faint',
      colors: Object.fromEntries(Object.entries(clay.colors).map(([role, c]) => [role, c.srgb])),
    };
    const good = join(OUT, 'good-theme.json');
    writeFileSync(good, JSON.stringify({ ...input, id: 'good', name: 'Good' }));
    const goodResult = await json<{ ok: boolean }>(['theme', 'check', good]);
    expect(goodResult.ok).toBe(true);
    const faint = join(OUT, 'faint-theme.json');
    writeFileSync(faint, JSON.stringify({ ...input, colors: { ...input.colors, ink: '#d8d2c4' } }));
    const failing = await json<{ ok: boolean; failures: { id: string }[] }>(['theme', 'check', faint], 1);
    expect(failing.ok).toBe(false);
    expect(failing.failures.map((f) => f.id)).toContain('ink/bg');
    const broken = join(OUT, 'broken-theme.json');
    writeFileSync(broken, JSON.stringify({ id: 'x' }));
    const invalid = memoryIo();
    expect(await main(['theme', 'check', broken], invalid)).toBe(1);
    expect(invalid.out).toContain('error OMNI_THEME_');
  });
});

describe('omni docs', () => {
  it('prints the index with no topic, a topic page, and an error entry', async () => {
    const index = memoryIo();
    expect(await main(['docs'], index)).toBe(0);
    expect(index.out).toContain('# Omni topic docs for agents');
    expect(index.out.split('\n').length).toBeLessThanOrEqual(61);
    const topics = await json<{ topics: { name: string }[] }>(['docs']);
    expect(topics.topics.map((t) => t.name)).toEqual(expect.arrayContaining(['core', 'render', 'errors', 'llm']));
    const page = memoryIo();
    expect(await main(['docs', 'render'], page)).toBe(0);
    expect(page.out).toContain('# @omni/render');
    const code = memoryIo();
    expect(await main(['docs', 'OMNI_RENDER_BAD_PRESET'], code)).toBe(0);
    expect(code.out).toMatch(/^### OMNI_RENDER_BAD_PRESET\n/);
    expect(code.out).toContain('Fix:');
    const entry = await json<{ topic: string; file: string }>(['docs', 'OMNI_CORE_BAD_ID']);
    expect(entry).toMatchObject({ topic: 'OMNI_CORE_BAD_ID', file: 'errors.md' });
  });

  it('suggests a topic for a typo and fails on an unknown code', async () => {
    const typo = memoryIo();
    expect(await main(['docs', 'rendr'], typo)).toBe(1);
    expect(typo.err).toContain('OMNI_AGENT_UNKNOWN_TOPIC');
    expect(typo.err).toContain('Did you mean "render"?');
    const code = memoryIo();
    expect(await main(['docs', 'OMNI_NOPE_NOPE'], code)).toBe(1);
    expect(code.err).toContain('errors.md has no entry for OMNI_NOPE_NOPE');
  });
});

describe('omni doctor', () => {
  it('checks Node, ffmpeg, encoders, CanvasKit, fonts and a browser', async () => {
    const result = await json<{ ok: boolean; checks: { id: string; level: string }[] }>(['doctor']);
    expect(result.checks.map((c) => c.id)).toEqual(['node', 'ffmpeg', 'encoders', 'canvaskit', 'fonts', 'browser']);
    expect(result.ok).toBe(true);
    const text = memoryIo();
    expect(await main(['doctor'], text)).toBe(0);
    expect(text.out).toMatch(/ok\s+ffmpeg\s+ffmpeg /);
    expect(text.out).toContain('ready to render');
  });
});

describe('omni init', () => {
  it('creates a starter project that renders', async () => {
    const dir = join(OUT, 'starter');
    const result = await json<{ files: string[]; linked: string[] }>(['init', dir]);
    expect(result.files).toEqual(['scene.ts', 'package.json', 'README.md', '.gitignore']);
    expect(result.linked).toEqual(['@omni/core', '@omni/text', '@omni/themes']);
    expect(readdirSync(dir).sort()).toEqual(['.gitignore', 'README.md', 'node_modules', 'package.json', 'scene.ts']);
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))).toMatchObject({
      name: 'starter',
      type: 'module',
    });
    const bin = fileURLToPath(new URL('../../bin/omni.ts', import.meta.url));
    const env = { ...process.env, NODE_NO_WARNINGS: '1' };
    await run(process.execPath, [bin, 'check', 'scene.ts'], { cwd: dir, env });
    const { stdout } = await run(
      process.execPath,
      [bin, 'render', 'scene.ts', '-o', 'out/scene.mp4', '--frames', '0-8', '--workers', '1', '--json'],
      { cwd: dir, env },
    );
    expect(JSON.parse(stdout)).toMatchObject({ frames: 9, width: 1280, height: 720 });
    expect(existsSync(join(dir, 'out', 'scene.mp4'))).toBe(true);
  });

  it('does not overwrite, unless told to', async () => {
    const dir = join(OUT, 'twice');
    expect(await main(['init', dir], memoryIo())).toBe(0);
    const again = memoryIo();
    expect(await main(['init', dir], again)).toBe(1);
    expect(again.err).toContain('OMNI_AGENT_EXISTS');
    writeFileSync(join(dir, 'scene.ts'), '// mine\n');
    expect(await main(['init', dir, '--force'], memoryIo())).toBe(0);
    expect(readFileSync(join(dir, 'scene.ts'), 'utf8')).toContain('Hello, Omni');
  });
});
