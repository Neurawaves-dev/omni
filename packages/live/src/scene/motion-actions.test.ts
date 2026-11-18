import '@omni/math';
import { composition, evaluate, group, rect } from '@omni/core';
import { textReady } from '@omni/text';
import { beforeAll, describe, expect, it } from 'vitest';
import { BUILTIN_ACTIONS } from './actions.ts';
import { liveScene } from './live-scene.ts';
import { chartLabels, FLOW_SPAN, freeNames, MOTION_ACTIONS, valuesAt } from './motion-actions.ts';

beforeAll(async () => {
  await textReady();
});

const base = (withStage = true) =>
  composition({
    id: 'board',
    width: 1920,
    height: 1080,
    fps: 30,
    duration: 1,
    children: [
      rect({ id: 'bg', x: 960, y: 540, width: 1920, height: 1080, fill: '#0b1020' }),
      ...(withStage ? [group({ id: 'stage', children: [] })] : []),
    ],
  });

const ACTIONS = { ...BUILTIN_ACTIONS, ...MOTION_ACTIONS };

function setup(withStage = true) {
  const scene = liveScene({ base: base(withStage), theme: { accent: '#22d3ee', text: '#f8fafc' } });
  const cue = (verb: string, t: number, ...args: string[]) => {
    const action = ACTIONS[verb];
    if (action === undefined) throw new Error(`no verb ${verb}`);
    for (const m of action.run({ scene, at: t, end: t, span: false, args })) scene.apply(m);
  };
  return { scene, cue };
}

const opOf = (scene: ReturnType<typeof setup>['scene'], id: string, t: number) =>
  evaluate(scene.ir, t).ops.find((o) => o.op !== 'begin' && o.op !== 'end' && o.id === id) as
    | Record<string, unknown>
    | undefined;

describe('generative motion verbs', () => {
  it('plot draws a function under the stage, and its values tween and flow', () => {
    const { scene, cue } = setup();
    cue('plot', 1, 'w', 'a*sin(k*x - p)', '960', '540', '1400', '360', 'a=1', 'k=2', 'p=0');
    expect(scene.node('w')?.parent).toBe('stage');
    expect(opOf(scene, 'w.line', 0.5)).toBeUndefined();
    expect(scene.node('w.glow')?.parent).toBe('w');
    expect(opOf(scene, 'w.line', 2.5)).toBeDefined();
    cue('flow', 2, 'w', 'p', '3');
    expect(valuesAt(scene, 'w', 2).p).toBeCloseTo(0, 6);
    expect(valuesAt(scene, 'w', 4).p).toBeCloseTo(6, 6);
    // A tween of another value keeps the flow running through and after it.
    cue('tween', 4, 'w', 'a', '0', '1');
    expect(valuesAt(scene, 'w', 5).a).toBeCloseTo(0, 6);
    expect(valuesAt(scene, 'w', 5).p).toBeCloseTo(9, 4);
    expect(valuesAt(scene, 'w', 10).p).toBeCloseTo(24, 4);
    expect(valuesAt(scene, 'w', FLOW_SPAN).p).toBeGreaterThan(1000);
    cue('flow', 10, 'w', 'p', '0');
    expect(valuesAt(scene, 'w', 20).p).toBeCloseTo(24, 4);
  });

  it('plot refuses an expression whose names have no value, before anything changes', () => {
    const { scene, cue } = setup();
    expect(() => cue('plot', 1, 'w', 'sin(k*x)', '960', '540')).toThrow(/k=1/);
    expect(scene.has('w')).toBe(false);
    expect(freeNames('A*sin(2pi*f*x - p) + sqrt(x) * e')).toEqual(['A', 'f', 'p']);
  });

  it('tex, path, arrow, ring, ripple, chart and count add drawable nodes', () => {
    const { scene, cue } = setup();
    cue('tex', 1, 'e', '960', '200', 'y = A\\sin(kx)');
    cue('path', 1, 'p', 'M 100 100 C 300 0 500 200 700 100');
    cue('arrow', 1, 'a', '100', '900', '600', '900');
    cue('ring', 1, 'r', '960', '540', '300');
    cue('ripple', 1, 'rp', '400', '540', '#f472b6', '3');
    cue('chart', 1, 'c', '1400', '700', '600', '400', '3,5,8', 'a,b,c');
    cue('count', 1, 'n', '960', '900', '0', '30', '1', '96', ' dB');
    for (const id of ['e', 'p', 'a', 'r', 'rp.0', 'c.bar2', 'c.label1', 'n'])
      expect(opOf(scene, id, 2.5), id).toBeDefined();
    expect(opOf(scene, 'n', 2.5)?.text ?? (scene.valueAt('n', 'text', 2.5) as string)).toBeDefined();
    expect(scene.valueAt('n', 'text', 2.5)).toBe('30 dB');
    expect(scene.valueAt('n', 'text', 1)).toBe('0 dB');
  });

  it('camera glides the stage so a point is centered, and built-in shapes ride along', () => {
    const { scene, cue } = setup();
    cue('circle', 0.5, 'dot', '480', '270', '40');
    expect(scene.node('dot')?.parent).toBe('stage');
    cue('camera', 1, '480', '270', '2', '1');
    expect(scene.valueAt('stage', 'x', 2)).toBeCloseTo(960 - 2 * 480, 6);
    expect(scene.valueAt('stage', 'y', 2)).toBeCloseTo(540 - 2 * 270, 6);
    expect(scene.valueAt('stage', 'scale', 2)).toBeCloseTo(2, 6);
    const matrix = opOf(scene, 'dot', 2.5)?.matrix as number[];
    expect(matrix[4]).toBeCloseTo(960, 3);
    expect(matrix[5]).toBeCloseTo(540, 3);
  });

  it('camera needs a stage; shapes without one stay at the root', () => {
    const { scene, cue } = setup(false);
    expect(() => cue('camera', 1, '480', '270', '2')).toThrow(/stage/);
    cue('rect', 1, 'b', '100', '100', '50', '50');
    expect(scene.node('b')?.parent).toBe(scene.ir.root);
  });

  it('a name reused after clear gets a new node, and later cues reach the new one', () => {
    const { scene, cue } = setup();
    cue('plot', 1, 'w', 'sin(x - p)', '960', '400', 'p=0');
    cue('clear', 3);
    cue('plot', 4, 'w', 'a*sin(x)', '960', '600', 'a=1');
    expect(scene.has('w:2')).toBe(true);
    cue('tween', 5, 'w', 'a', '0.5', '0.5');
    expect(valuesAt(scene, 'w:2', 6).a).toBeCloseTo(0.5, 6);
    // A visible node is faded out when its name is taken again.
    cue('circle', 7, 'dot', '100', '100', '40');
    cue('circle', 8, 'dot', '300', '100', '40');
    expect(scene.valueAt('dot', 'opacity', 9)).toBe(0);
    expect(scene.valueAt('dot:2', 'opacity', 9)).toBe(1);
  });

  it('chart labels keep thousands separators and accept "|"', () => {
    expect(chartLabels('100 hertz,5,000 hertz', 2)).toEqual(['100 hertz', '5,000 hertz']);
    expect(chartLabels('a|b, c', 2)).toEqual(['a', 'b, c']);
    expect(chartLabels('light,medium,heavy', 3)).toEqual(['light', 'medium', 'heavy']);
  });

  it('the log replays to the same scene', () => {
    const { scene, cue } = setup();
    cue('plot', 1, 'w', 'sin(x - p)', '960', '540', 'p=0');
    cue('flow', 1.5, 'w', 'p', '2');
    cue('chart', 2, 'c', '960', '700', '600', '300', '1,2');
    const copy = liveScene({ base: base(), theme: scene.theme });
    for (const e of scene.log) copy.apply(e.mutation);
    expect(JSON.stringify(evaluate(copy.ir, 3.3).ops)).toBe(JSON.stringify(evaluate(scene.ir, 3.3).ops));
  });
});
