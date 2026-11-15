import { composition, ellipse, evaluate, group, path, rect } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { BUILTIN_ACTIONS } from './actions.ts';
import { framesValue, liveScene } from './live-scene.ts';
import { summarize } from './summary.ts';

const base = () =>
  composition({
    id: 'board',
    width: 1280,
    height: 720,
    fps: 30,
    duration: 1,
    children: [
      rect({ id: 'bg', x: 640, y: 360, width: 1280, height: 720, fill: '#111827' }),
      group({
        id: 'shapes',
        children: [ellipse({ id: 'dot', x: 100, y: 100, width: 20, height: 20, fill: '#fff', opacity: 0 })],
      }),
      rect({ id: 'bar', x: 640, y: 600, width: 100, height: 40, fill: '#22c55e' }),
    ],
  });

const opacityAt = (ir: ReturnType<typeof base>, id: string, t: number) => {
  // Nodes at opacity 0 draw nothing; nodes outside their window are not in the scene yet (null).
  const op = evaluate(ir, t).ops.find((o) => o.op !== 'begin' && o.op !== 'end' && o.id === id);
  const node = ir.nodes[id];
  const start = node?.window?.[0];
  if (typeof start === 'number' && t < start) return null;
  return op === undefined ? 0 : (op as { opacity: number }).opacity;
};

describe('live scene', () => {
  it('applies timed changes: the IR shows the scene as it was at any session time', () => {
    const scene = liveScene({ base: base() });
    const at = (verb: string, t: number, ...args: string[]) => {
      const action = BUILTIN_ACTIONS[verb];
      for (const m of action?.run({ scene, at: t, end: t, span: false, args }) ?? []) scene.apply(m);
    };
    at('show', 2, 'dot');
    at('move', 3, 'dot', '300', '200');
    at('circle', 4, 'c1', '640', '360', '80', '#f59e0b');
    at('hide', 5, 'dot');
    expect(scene.ir.durationFrames).toBe(3600 * 30);
    expect(opacityAt(scene.ir, 'dot', 1.9)).toBe(0);
    expect(opacityAt(scene.ir, 'dot', 2.4)).toBe(1);
    expect(opacityAt(scene.ir, 'dot', 5.3)).toBe(0);
    expect(scene.valueAt('dot', 'x', 2.9)).toBe(100);
    expect(scene.valueAt('dot', 'x', 3.6)).toBe(300);
    // The circle does not exist before its cue: its window starts there.
    expect(opacityAt(scene.ir, 'c1', 3.99)).toBeNull();
    expect(opacityAt(scene.ir, 'c1', 4.5)).toBe(1);
    expect(scene.log.map((e) => e.mutation.op)).toEqual([
      'animate',
      'animate',
      'animate',
      'add',
      'keyframes',
      'animate',
    ]);
    expect(scene.version).toBe(6);
  });

  it('colors the line of an outline and the fill of a shape', () => {
    const scene = liveScene({
      base: composition({
        id: 'c',
        width: 100,
        height: 100,
        fps: 30,
        duration: 1,
        children: [path({ id: 'line', d: 'M 0 0 L 10 10', stroke: '#fff' }), rect({ id: 'box', fill: '#000' })],
      }),
    });
    for (const target of ['line', 'box']) {
      for (const m of BUILTIN_ACTIONS.color?.run({ scene, at: 1, end: 1, span: false, args: [target, '#22c55e'] }) ??
        []) {
        scene.apply(m);
      }
    }
    expect(scene.valueAt('line', 'stroke', 2)).toBe('#22c55e');
    expect(scene.valueAt('line', 'fill', 2)).toBeNull();
    expect(scene.valueAt('box', 'fill', 2)).toBe('#22c55e');
    // A pulse scales a path about the middle of its bounds.
    for (const m of BUILTIN_ACTIONS.pulse?.run({ scene, at: 3, end: 3, span: false, args: ['line'] }) ?? [])
      scene.apply(m);
    expect([scene.valueAt('line', 'originX', 3), scene.valueAt('line', 'originY', 3)]).toEqual([5, 5]);
    expect(scene.valueAt('line', 'scale', 3.15)).toBeCloseTo(1.15, 6);
  });

  it('starts a change from what is on screen when it cuts into another', () => {
    const scene = liveScene({ base: base() });
    scene.apply({ op: 'animate', at: 1, id: 'bar', prop: 'width', to: 300, duration: 1 });
    scene.apply({ op: 'animate', at: 1.5, id: 'bar', prop: 'width', to: 0, duration: 0.5 });
    expect(scene.valueAt('bar', 'width', 1.5)).toBe(200);
    expect(scene.valueAt('bar', 'width', 2)).toBe(0);
    expect(
      framesValue(
        [
          { at: 0, value: [0, 10] },
          { at: 1, value: [10, 20] },
        ],
        0.5,
        null,
      ),
    ).toEqual([5, 15]);
  });

  it('rejects invalid changes and leaves the scene as it was', () => {
    const scene = liveScene({ base: base() });
    const before = scene.ir;
    expect(() => scene.apply({ op: 'animate', at: 1, id: 'nope', prop: 'x', to: 1, duration: 0 })).toThrowError(
      expect.objectContaining({ code: 'OMNI_LIVE_SCENE' }),
    );
    expect(() => scene.apply({ op: 'animate', at: 1, id: 'bar', prop: 'wobble', to: 1, duration: 0 })).toThrowError(
      /has no prop "wobble"/,
    );
    expect(() => scene.apply({ op: 'add', at: 1, node: { id: 'bar', type: 'rect' } })).toThrowError(/already exists/);
    expect(() =>
      scene.apply({ op: 'animate', at: 1, id: 'bar', prop: 'fill', to: 'not-a-color', duration: 0 }),
    ).toThrowError(expect.objectContaining({ code: 'OMNI_LIVE_SCENE' }));
    expect(scene.ir).toBe(before);
    expect(scene.log).toEqual([]);
  });

  it('binds a prop to a live value with smoothing, deterministic in what was fed', () => {
    const run = () => {
      const scene = liveScene({ base: base() });
      scene.apply({ op: 'bind', at: 0, id: 'bar', prop: 'width', source: 'speed', default: 100, smoothing: 0.2 });
      scene.feed('speed', 100, 1);
      scene.feed('speed', 500, 2);
      scene.feed('speed', 300, 2.3);
      return scene;
    };
    const scene = run();
    const width = (t: number) => {
      const op = evaluate(scene.ir, t, { drivers: scene.drivers }).ops.find((o) => o.op === 'rect' && o.id === 'bar');
      return (op as { rect: { width: number } }).rect.width;
    };
    expect(width(1.5)).toBe(100);
    // One time constant after the jump: 63% of the way.
    expect(width(2 + 0.2)).toBeCloseTo(100 + 400 * (1 - Math.exp(-1)), 0);
    // The second value cuts in from what was shown at 2.3, then settles on 300.
    const shown = width(2.3);
    expect(shown).toBeGreaterThan(300);
    expect(width(2.3 + 2)).toBe(300);
    expect(scene.latest('speed')).toBe(300);
    expect(run().drivers).toEqual(scene.drivers);
    expect(() => scene.feed('speed', 1, 1)).toThrowError(/time order/);
    expect(() => scene.feed('other', 1, 3)).toThrowError(/No prop is bound/);
  });

  it('summarizes nodes with bounds and visibility, and lists bound props without their values', () => {
    const scene = liveScene({ base: base() });
    scene.apply({ op: 'bind', at: 0, id: 'bar', prop: 'width', source: 'speed', default: 100 });
    scene.feed('speed', 240, 0.5);
    const s = summarize(scene, 1);
    expect(s).toMatchObject({ width: 1280, height: 720, time: 1 });
    expect(s.nodes).toEqual([
      { id: 'bg', type: 'rect', bounds: [0, 0, 1280, 720], visible: true },
      { id: 'shapes', type: 'group', bounds: [90, 90, 20, 20], visible: false },
      { id: 'dot', type: 'ellipse', bounds: [90, 90, 20, 20], visible: false },
      { id: 'bar', type: 'rect', bounds: [520, 580, 240, 40], visible: true, bound: ['width'] },
    ]);
    expect(summarize(scene, 1, { values: true }).nodes[3]?.values).toEqual({ width: 240 });
    expect(summarize(scene, 1, { visibleOnly: true }).nodes.map((n) => n.id)).toEqual(['bg', 'bar']);
  });
});
