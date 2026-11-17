import {
  at,
  type Composition,
  composition,
  createRegistry,
  driver,
  ellipse,
  evaluate,
  group,
  keyframes,
  nest,
  node,
  rect,
  sequence,
  serialize,
  spring,
  stagger,
  tween,
} from '@omni/core';
import { describe, expect, it } from 'vitest';
import '../index.ts';
import { audioGraph, bus, sfx, synth } from '@omni/audio';
import { terminal } from '@omni/themes';
import { registerScene } from '../index.ts';
import { compileScene, sceneComposition } from './compile.ts';
import { printScene } from './print.ts';
import { compileSceneText } from './text.ts';

const ok = (scene: unknown): Composition => {
  const result = compileScene(scene);
  if (!result.ok) throw new Error(result.errors.map((e) => `${e.code} ${e.path}: ${e.message}`).join('\n'));
  return result.ir;
};

const errors = (scene: unknown) => {
  const result = compileScene(scene);
  expect(result.ok).toBe(false);
  return result.errors.map((e) => ({ code: e.code, path: e.path as string, message: e.message, hint: e.hint }));
};

const base = { id: 's', width: 640, height: 360, fps: 30, duration: 4 };

describe('JSON scenes compile to the IR the TS builders make', () => {
  it('nodes, props and every animation kind', () => {
    const json = {
      ...base,
      seed: 9,
      anchors: { hit: { kind: 'marker', ref: 'hit', time: 1.5 } },
      children: [
        {
          type: 'group',
          id: 'g',
          opacity: { kind: 'tween', from: 0, to: 1, duration: 0.5 },
          children: [
            {
              type: 'rect',
              width: 100,
              fill: '#ff8800',
              x: {
                kind: 'keyframes',
                frames: [
                  [0, 0],
                  [1, 200, 'cubic-out'],
                ],
              },
            },
            {
              type: 'ellipse',
              scale: { kind: 'spring', from: 0, to: 1, start: { anchor: 'hit' }, duration: 0.6, bounce: 0.3 },
              y: { kind: 'spring', from: 0, to: 10, damping: 12 },
              rotation: { kind: 'driver', source: 'knob', default: 0 },
              width: { kind: 'expr', src: 'lerp(50,  100, clamp(t, 0, 1))' },
            },
          ],
        },
      ],
    };
    const ts = composition({
      ...base,
      seed: 9,
      anchors: { hit: { kind: 'marker', ref: 'hit', time: 1.5 } },
      children: [
        group({
          id: 'g',
          opacity: tween(0, 1, { duration: 0.5 }),
          children: [
            rect({
              width: 100,
              fill: '#ff8800',
              x: keyframes([
                [0, 0],
                [1, 200, 'cubic-out'],
              ]),
            }),
            node('ellipse', {
              scale: spring(0, 1, { start: at('hit'), duration: 0.6, bounce: 0.3 }),
              y: spring(0, 10, { damping: 12 }),
              rotation: driver('knob', 0),
              width: { kind: 'expr', lang: 'omni', src: 'lerp(50, 100, clamp(t, 0, 1))' },
            }),
          ],
        }),
      ],
    });
    expect(serialize(ok(json))).toBe(serialize(ts));
  });

  it('stagger, sequence and nest items', () => {
    const inner = {
      id: 'inner',
      width: 200,
      height: 100,
      fps: 30,
      duration: 2,
      children: [{ type: 'rect', id: 'box' }],
    };
    const json = {
      ...base,
      children: [
        { stagger: 0.1, from: 'center', children: [{ type: 'rect' }, { type: 'rect' }, { type: 'ellipse' }] },
        {
          sequence: [{ node: { type: 'rect', id: 'a' }, duration: 1 }, [{ type: 'rect', id: 'b', window: [0, 3] }, 2]],
          gap: 0.5,
        },
        { nest: inner, id: 'n', start: 1, rate: 2, x: 20 },
      ],
    };
    const innerTs = composition({
      id: 'inner',
      width: 200,
      height: 100,
      fps: 30,
      duration: 2,
      children: [rect({ id: 'box' })],
    });
    const ts = composition({
      ...base,
      children: [
        ...stagger([rect(), rect(), ellipse()], 0.1, { from: 'center' }),
        ...sequence([{ node: rect({ id: 'a' }), duration: 1 }, [rect({ id: 'b', window: [0, 3] }), 2]], { gap: 0.5 }),
        nest(innerTs, { id: 'n', start: 1, rate: 2, x: 20 }),
      ],
    });
    expect(serialize(ok(json))).toBe(serialize(ts));
  });

  it('the audio graph, with sfx', () => {
    const json = {
      ...base,
      anchors: { beat: { kind: 'beat', ref: '1', time: 1 } },
      audio: {
        nodes: [
          { kind: 'synth', id: 'pad', recipe: 'chime', gain: { kind: 'tween', from: -30, to: -6, duration: 1 } },
          { kind: 'sfx', id: 'pop', role: 'appear', start: { anchor: 'beat' } },
          { kind: 'bus', id: 'out', inputs: ['pad', 'pop'] },
        ],
        output: 'out',
      },
    };
    const ts = composition({
      ...base,
      anchors: { beat: { kind: 'beat', ref: '1', time: 1 } },
      audio: audioGraph({
        nodes: [
          synth({ id: 'pad', recipe: 'chime', gain: tween(-30, -6, { duration: 1 }) }),
          sfx('appear', at('beat'), { id: 'pop' }),
          bus({ id: 'out', inputs: ['pad', 'pop'] }),
        ],
        output: 'out',
      }),
    });
    expect(serialize(ok(json))).toBe(serialize(ts));
  });

  it('evaluates expressions through core', () => {
    const ir = ok({
      ...base,
      children: [
        { type: 'rect', id: 'r', width: 10, fill: '#fff', x: { kind: 'expr', src: "t * 100 + prop('width')" } },
      ],
    });
    const op = evaluate(ir, 2).ops[0] as { matrix: number[] };
    expect(op.matrix[4]).toBe(210);
  });

  it('counts nodes and anchors', () => {
    const result = compileScene({
      ...base,
      anchors: { a: { kind: 'marker', ref: 'a', time: 0 } },
      children: [{ type: 'rect' }],
    });
    expect(result).toMatchObject({ ok: true, nodes: 2, anchors: 1 });
  });

  it('prints back to an equal scene', () => {
    const scene = {
      ...base,
      children: [{ type: 'rect', id: 'r', x: { kind: 'expr', src: 't * 2' }, children: [{ type: 'ellipse' }] }],
    };
    const ir = ok(scene);
    expect(serialize(ok(printScene(ir)))).toBe(serialize(ir));
  });

  it('works with a registry of its own', () => {
    const registry = createRegistry();
    registerScene(registry);
    registry.register({ type: 'chart.bar', props: { value: { type: { kind: 'number', min: 0 }, default: 0 } } });
    const result = compileScene({ ...base, children: [{ type: 'chart.bar', value: 3 }] }, { registry });
    expect(result.ok).toBe(true);
    const typo = compileScene({ ...base, children: [{ type: 'chart.bar', valeu: 3 }] }, { registry });
    expect(typo.ok ? [] : typo.errors[0]?.message).toContain('Did you mean "value"?');
  });
});

describe('errors', () => {
  it('collects every problem, each with a JSON path, a scene code and a hint', () => {
    const found = errors({
      id: 's',
      height: 360,
      fps: 30,
      durration: 4,
      duration: 4,
      anchors: { hit: { kind: 'marker', ref: 'hit', time: 1 } },
      children: [
        { type: 'rectangle', width: 10 },
        { type: 'rect', fil: '#fff', widht: 20 },
        { type: 'rect', fill: 'notacolor', opacity: 2 },
        { type: 'rect', x: { kind: 'twen', from: 0, to: 1 } },
        { type: 'rect', x: { kind: 'tween', from: 0, to: 1 } },
        { type: 'rect', x: { kind: 'tween', from: 0, to: 1, duration: 1, start: { anchor: 'hti' } } },
        { type: 'rect', x: { kind: 'expr', src: '1 + * 2' } },
        { type: 'rect', x: { kind: 'expr', src: 'sni(t) + anchor("nope")' } },
        { type: 'rect', id: 'dup' },
        { type: 'ellipse', id: 'dup' },
        { type: 'rect', id: 'a/b' },
        { type: 'rect', window: [0] },
        { type: 'rect', time: [{ op: 'shfit', by: 1 }] },
        { width: 4 },
      ],
      audio: { nodes: [{ kind: 'sinth', id: 'x' }], output: 'x' },
    });
    const by = (path: string) => found.filter((e) => e.path === path);
    expect(by('width')[0]?.code).toBe('OMNI_SCENE_MISSING_FIELD');
    expect(by('durration')[0]?.message).toContain('Did you mean "duration"?');
    expect(by('children[0].type')[0]).toMatchObject({ code: 'OMNI_SCENE_UNKNOWN_TYPE' });
    expect(by('children[0].type')[0]?.message).toContain('Did you mean "rect"?');
    expect(by('children[1].fil')[0]?.message).toContain('Did you mean "fill"?');
    expect(by('children[1].widht')[0]?.message).toContain('Did you mean "width"?');
    expect(by('children[2].fill')[0]?.code).toBe('OMNI_SCENE_BAD_VALUE');
    expect(by('children[3].x.kind')[0]?.message).toContain('Did you mean "tween"?');
    expect(by('children[4].x.duration')[0]?.code).toBe('OMNI_SCENE_MISSING_FIELD');
    expect(by('children[5].x.start.anchor')[0]?.message).toContain('Did you mean "hit"?');
    expect(by('children[6].x.src')[0]).toMatchObject({ code: 'OMNI_SCENE_EXPR_SYNTAX' });
    expect(by('children[6].x.src')[0]?.message).toContain('column 5');
    expect(by('children[7].x.src').map((e) => e.code)).toEqual(['OMNI_SCENE_EXPR_UNKNOWN']);
    expect(by('children[9].id')[0]?.code).toBe('OMNI_SCENE_DUPLICATE_ID');
    expect(by('children[10].id')[0]?.code).toBe('OMNI_SCENE_BAD_ID');
    expect(by('children[11].window')[0]?.code).toBe('OMNI_SCENE_BAD_TIME');
    expect(by('children[12].time[0]')[0]?.message).toContain('Did you mean "shift"?');
    expect(by('children[13].type')[0]?.code).toBe('OMNI_SCENE_MISSING_FIELD');
    expect(by('audio.nodes[0].kind')[0]?.message).toContain('Did you mean "synth"?');
    for (const e of found) {
      expect(e.code).toMatch(/^OMNI_SCENE_[A-Z_]+$/);
      expect(e.hint.length).toBeGreaterThan(10);
      expect(e.path.length).toBeGreaterThan(0);
    }
    expect(found.length).toBeGreaterThanOrEqual(17);
  });

  it('reports what core finds too, at JSON paths', () => {
    const found = errors({
      ...base,
      children: [
        { type: 'rect', id: 'ok', width: 5 },
        { type: 'rect', time: [{ op: 'loop', period: -1 }] },
        { type: 'image', asset: 'missing' },
        { type: 'rect', x: { kind: 'expr', src: "prop('nobody', 'x')" } },
      ],
    });
    const paths = found.map((e) => `${e.code} ${e.path}`);
    expect(paths).toContain('OMNI_SCENE_BAD_TIME children[1].time[0]');
    expect(paths.some((p) => p.startsWith('OMNI_SCENE_UNKNOWN_NODE children[3].x'))).toBe(true);
  });

  it('positions JSON syntax errors', () => {
    const result = compileSceneText('{\n  "id": "s",\n  "width": 640,,\n}');
    expect(result.ok).toBe(false);
    const [e] = result.ok ? [] : result.errors;
    expect(e?.code).toBe('OMNI_SCENE_NOT_JSON');
    expect(e?.path).toBe('(text):3:16');
  });

  it('throws all of them at once from sceneComposition', () => {
    expect(() => sceneComposition({ ...base, children: [{ type: 'rect', fil: 1 }, { type: 'rekt' }] })).toThrowError(
      expect.objectContaining({
        details: expect.objectContaining({ issues: expect.arrayContaining([expect.anything(), expect.anything()]) }),
      }),
    );
  });
});

describe('theme', () => {
  const themed = (id: string, extra: object = {}) => ({
    ...base,
    theme: { id },
    children: [
      {
        type: 'rect',
        id: 'card',
        width: 100,
        height: 50,
        fill: { kind: 'expr', src: "theme('color.accent')" },
        ...extra,
      },
    ],
  });

  it('accepts a built-in theme id and hands its tokens to expressions', () => {
    const ir = ok(themed('clay'));
    expect(ir.theme).toEqual({ id: 'clay' });
    const card = evaluate(ir, 0).ops.find((o) => o.id === 'card') as unknown as { fill: { color: number[] } };
    // clay's accent is a terracotta: red above green above blue.
    const [r, g, b] = card.fill.color as [number, number, number];
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
  });

  it('gives the same scene another look under another theme', () => {
    const fillOf = (id: string) =>
      (evaluate(ok(themed(id)), 0).ops.find((o) => o.id === 'card') as unknown as { fill: { color: number[] } }).fill
        .color;
    expect(fillOf('clay')).not.toEqual(fillOf('terminal'));
  });

  it('prints the theme back, and the printed scene compiles to the same IR', () => {
    const ir = ok(themed('paper'));
    expect(printScene(ir).theme).toEqual({ id: 'paper' });
    expect(serialize(ok(printScene(ir)))).toBe(serialize(ir));
  });

  it('rejects an unknown id at theme.id, naming the closest built-in', () => {
    const [issue] = errors(themed('clays'));
    expect(issue?.path).toBe('theme.id');
    expect(issue?.message).toContain('clay');
    expect(issue?.hint.length).toBeGreaterThan(10);
  });

  describe('inline themes', () => {
    const inline = (id: string): Record<string, unknown> => ({
      ...JSON.parse(JSON.stringify(terminal)),
      id,
      name: 'Inline',
    });

    it('carries the theme in the IR, uses it instead of the registry lookup, and prints it back', () => {
      const tokens = inline('inline-demo');
      const ir = ok({ ...themed('inline-demo'), theme: { id: 'inline-demo', tokens } });
      expect(ir.theme).toEqual({ id: 'inline-demo', tokens });
      const card = evaluate(ir, 0).ops.find((o) => o.id === 'card') as unknown as { fill: { color: number[] } };
      expect(card.fill.color).toBeDefined();
      expect(printScene(ir).theme).toEqual({ id: 'inline-demo', tokens });
      expect(serialize(ok(printScene(ir)))).toBe(serialize(ir));
    });

    it('gives the same frames as the registered theme with the same definition', () => {
      const fill = (ir: Composition) =>
        (evaluate(ir, 0).ops.find((o) => o.id === 'card') as unknown as { fill: { color: number[] } }).fill.color;
      const tokens = JSON.parse(JSON.stringify(terminal)) as Record<string, unknown>;
      expect(fill(ok({ ...themed('terminal'), theme: { id: 'terminal', tokens } }))).toEqual(
        fill(ok(themed('terminal'))),
      );
    });

    it('reports a problem inside the theme at theme.tokens.<path>', () => {
      const tokens = inline('inline-demo') as { colors: Record<string, unknown> };
      tokens.colors.bg = 'not a color';
      const [issue] = errors({ ...themed('inline-demo'), theme: { id: 'inline-demo', tokens } });
      expect(issue?.path).toBe('theme.tokens.colors.bg');
    });

    it('requires tokens.id to equal theme.id, and tokens to be an object', () => {
      expect(errors({ ...themed('a'), theme: { id: 'a', tokens: inline('b') } })[0]?.path).toBe('theme.tokens.id');
      expect(errors({ ...themed('a'), theme: { id: 'a', tokens: 'x' } })[0]?.path).toBe('theme');
    });
  });

  it('still rejects a theme that is not { id }', () => {
    expect(errors({ ...base, theme: 'clay' })[0]?.path).toBe('theme');
    expect(errors({ ...base, theme: { id: 3 } })[0]?.path).toBe('theme');
  });
});
