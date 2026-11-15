import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { audioGraph, bus, sfx } from '@omni/audio';
import { at, composition, defaultRegistry, evaluate, rect, serialize, tween } from '@omni/core';
import { withPurityGuard } from '@omni/core/test-utils';
import { captions, cueAnchor, narrationAnchors, voiceClip } from '@omni/speech';
import { loadNarration } from '@omni/speech/node';
import { textReady } from '@omni/text';
import { Ajv } from 'ajv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileScene, sceneSchema } from '../src/index.ts';
import { loadScene } from './index.ts';

const EXAMPLES = fileURLToPath(new URL('../../../examples/', import.meta.url));
const NARRATION = `${EXAMPLES}spine/assets/narration-en.json`;
let dir: string;

beforeAll(async () => {
  await textReady();
  dir = await mkdtemp(join(tmpdir(), 'omni-scene-'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function sceneFile(name: string, scene: unknown): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, JSON.stringify(scene));
  return path;
}

const base = { id: 's', width: 1920, height: 1080, fps: 30, duration: 6 };

describe('loadScene', () => {
  it('loads the example scenes and counts their nodes and anchors', async () => {
    const result = await loadScene(`${EXAMPLES}json/layout.json`);
    expect(result).toMatchObject({ ok: true, anchors: 0, baseDir: `${EXAMPLES}json` });
    expect(result.ok && result.nodes).toBeGreaterThan(15);
  });

  it('reports a missing file and bad JSON', async () => {
    expect((await loadScene(join(dir, 'nope.json'))).errors[0]?.code).toBe('OMNI_SCENE_NOT_JSON');
    const bad = join(dir, 'bad.json');
    await writeFile(bad, '{ "id": ');
    expect((await loadScene(bad)).errors[0]?.code).toBe('OMNI_SCENE_NOT_JSON');
  });
});

describe('every problem at once, with text and layout', () => {
  it('reports prop problems, text style problems and layout problems in one run', () => {
    const result = compileScene({
      ...base,
      children: [
        { type: 'text', id: 'title', text: 'Hi', style: 'heading', layout: { alignX: 'safe' } },
        { type: 'text', id: 'body', text: 'Body', sise: 30, layout: { below: { to: 'titel' } } },
        { type: 'stack', id: 'card', padding: 'big', layout: { belwo: 'body' } },
        { type: 'rect', id: 'r', width: 10, layout: { inside: 'card' }, fill: '#zzz' },
      ],
    });
    expect(result.ok).toBe(false);
    const found = result.ok ? [] : result.errors.map((e) => `${e.code} ${e.path} ${e.message}`);
    const has = (start: string) =>
      expect(
        found.some((f) => f.startsWith(start)),
        `${start}\n${found.join('\n')}`,
      ).toBe(true);
    has('OMNI_SCENE_BAD_VALUE children[0].style');
    has('OMNI_SCENE_UNKNOWN_PROP children[1].sise');
    has('OMNI_SCENE_BAD_VALUE children[2].padding');
    has('OMNI_SCENE_BAD_VALUE children[3].fill');
    has('OMNI_SCENE_BAD_LAYOUT children[1].layout.below');
    has('OMNI_SCENE_BAD_LAYOUT children[2].layout.belwo');
    expect(found.find((f) => f.includes('sise'))).toContain('Did you mean "size"?');
  });
});

describe('narrations', () => {
  it('compile to the IR the TS speech helpers make', async () => {
    const n = await loadNarration(NARRATION);
    const file = await sceneFile('narrated.json', {
      ...base,
      narrations: { vo: { src: NARRATION, start: 0.5 } },
      assets: { voice: { kind: 'audio', src: 'voice.wav' } },
      audio: {
        nodes: [
          { kind: 'narration', id: 'voice', narration: 'vo', asset: 'voice' },
          { kind: 'sfx', id: 'pop', role: 'appear', start: { cue: 'show dot' } },
          { kind: 'bus', id: 'master', inputs: ['voice', 'pop'] },
        ],
        output: 'master',
      },
      children: [
        {
          type: 'rect',
          id: 'dot',
          opacity: { kind: 'tween', from: 0, to: 1, start: { cue: 'show dot' }, duration: 0.3 },
        },
        { type: 'captions', id: 'cc', narration: 'vo', x: 960, y: 1000, mode: 'highlight' },
      ],
    });
    const result = await loadScene(file);
    if (!result.ok) throw new Error(result.errors.map((e) => `${e.code} ${e.path}: ${e.message}`).join('\n'));
    const ts = composition({
      ...base,
      anchors: narrationAnchors(n, { start: 0.5 }),
      assets: { voice: { kind: 'audio', src: 'voice.wav' } },
      audio: audioGraph({
        nodes: [
          voiceClip(n, { id: 'voice', asset: 'voice', start: 0.5 }),
          sfx('appear', at(cueAnchor(n, 'show', 'dot')), { id: 'pop' }),
          bus({ id: 'master', inputs: ['voice', 'pop'] }),
        ],
        output: 'master',
      }),
      children: [
        rect({ id: 'dot', opacity: tween(0, 1, { start: at(cueAnchor(n, 'show', 'dot')), duration: 0.3 }) }),
        captions({ id: 'cc', narration: n, x: 960, y: 1000, mode: 'highlight' }),
      ],
    });
    expect(serialize(result.ir)).toBe(serialize(ts));
    expect(result.anchors).toBe(Object.keys(ts.anchors).length);
  });

  it('suggest the nearest cue, and say when a narration is missing', async () => {
    const file = await sceneFile('cues.json', {
      ...base,
      narrations: { vo: { src: NARRATION }, gone: { src: 'missing.json' } },
      children: [
        {
          type: 'rect',
          opacity: { kind: 'tween', from: 0, to: 1, start: { cue: 'show dto', narration: 'vo' }, duration: 1 },
        },
      ],
    });
    const result = await loadScene(file);
    const found = result.ok ? [] : result.errors.map((e) => `${e.code} ${e.path} ${e.message}`);
    expect(found.some((f) => f.startsWith('OMNI_SCENE_NARRATION narrations.gone.src'))).toBe(true);
    expect(found.find((f) => f.includes('children[0].opacity.start.cue'))).toContain('Did you mean {show dot}?');
  });
});

describe('expressions in compositions', () => {
  it('evaluate the same twice under the purity guard', () => {
    const result = compileScene({
      ...base,
      seed: 3,
      children: [
        {
          type: 'rect',
          id: 'r',
          fill: { kind: 'expr', src: "mix('#ff0000', '#0000ff', clamp(t / 6, 0, 1))" },
          x: { kind: 'expr', src: 'width / 2 + wiggle(2, 40, 3) + noise(t, 1) * 10' },
          y: { kind: 'expr', src: "anchor('beat') * 100 + rng(frame) * 5" },
          rotation: { kind: 'expr', src: "if(t > anchor('beat'), 45, 0)" },
        },
      ],
      anchors: { beat: { kind: 'beat', ref: '1', time: 1.2 } },
    });
    if (!result.ok) throw new Error(result.errors[0]?.message);
    for (const t of [0, 0.5, 1.3, 5.9]) {
      const a = withPurityGuard(() => evaluate(result.ir, t));
      const b = withPurityGuard(() => evaluate(result.ir, t));
      expect(b).toEqual(a);
    }
  });
});

describe('sceneSchema', () => {
  it('has a definition for every registered node type, and validates props by kind', async () => {
    const schema = sceneSchema(defaultRegistry);
    const definitions = schema.definitions as Record<string, unknown>;
    for (const type of ['group', 'rect', 'text', 'stack', 'row', 'captions'])
      expect(definitions).toHaveProperty(`Node_${type}`);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    for (const name of ['shapes.json', 'layout.json', 'layout-vertical.json']) {
      const { readFile } = await import('node:fs/promises');
      const ok = validate(JSON.parse(await readFile(`${EXAMPLES}json/${name}`, 'utf8')));
      expect(ok, `${name} ${JSON.stringify(validate.errors?.slice(0, 2))}`).toBe(true);
    }
    expect(validate({ ...base, children: [{ type: 'text', txt: 'x' }] })).toBe(false);
    expect(validate({ ...base, children: [{ type: 'rect', width: 'wide' }] })).toBe(false);
    expect(
      validate({ ...base, children: [{ type: 'rect', width: { kind: 'tween', from: 0, to: 1, duration: 1 } }] }),
    ).toBe(true);
  });
});

describe('docs/agents/scene.md', () => {
  it('has worked examples that compile and render', async () => {
    const { readFile } = await import('node:fs/promises');
    const doc = await readFile(new URL('../../../docs/agents/scene.md', import.meta.url), 'utf8');
    const blocks = [...doc.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1] as string);
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    for (const block of blocks) {
      const result = compileScene(JSON.parse(block));
      expect(result.ok, result.ok ? '' : result.errors.map((e) => `${e.code} ${e.path}: ${e.message}`).join('\n')).toBe(
        true,
      );
      if (result.ok) expect(evaluate(result.ir, 2).ops.length).toBeGreaterThan(0);
    }
  });
});
