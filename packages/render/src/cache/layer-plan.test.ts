import { type Composition, composition, ellipse, evaluateFrame, group, type NodeSpec, rect, tween } from '@omni/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createFrameRenderer,
  createNodeBackend,
  frameHash,
  isIsolated,
  type NodeRasterBackend,
  type NodeSurface,
  OpsView,
  planLayers,
  selectLayers,
} from '../index.ts';

const GRADIENT = {
  type: 'linear',
  from: [-160, 0],
  to: [160, 0],
  stops: [
    { offset: 0, color: '#0f172a' },
    { offset: 1, color: '#4c1d95' },
  ],
} as const;

function comp(children: NodeSpec[]): Composition {
  return composition({ id: 'plan', width: 320, height: 180, fps: 30, duration: 2, children });
}

const background = (extra: NodeSpec[] = []): NodeSpec =>
  group({
    id: 'bg',
    children: [
      rect({ id: 'sky', x: 160, y: 90, width: 320, height: 180, fill: GRADIENT as never }),
      ellipse({ id: 'sun', x: 250, y: 50, width: 40, height: 40, fill: '#fde68a' }),
      ...extra,
    ],
  });

const mover = (): NodeSpec =>
  group({
    id: 'fg',
    children: [
      rect({ id: 'mover', x: tween(40, 280, { duration: 1 }), y: 140, width: 30, height: 30, fill: '#22c55e' }),
    ],
  });

let backend: NodeRasterBackend;
let surface: NodeSurface;
beforeAll(async () => {
  backend = await createNodeBackend();
  surface = backend.createSurface(320, 180);
});
afterAll(() => backend.dispose());

function choose(ir: Composition, frame: number, ignoreCost = false) {
  const env = backend.env(surface);
  const cur = new OpsView(evaluateFrame(ir, frame).ops);
  const next = new OpsView(evaluateFrame(ir, frame + 1).ops);
  return selectLayers(env, planLayers(ir), cur, next, { ignoreCost });
}

describe('layer candidates', () => {
  it('lists the candidate ancestors of every node, outermost first', () => {
    const plan = planLayers(comp([background(), mover()]));
    expect(plan.chains.get('sky')).toEqual(['root', 'bg']);
    expect(plan.chains.get('mover')).toEqual(['root', 'fg']);
    expect(plan.chains.get('bg')).toEqual(['root']);
    expect(plan.chains.get('root')).toEqual([]);
  });
});

describe('selectLayers', () => {
  it('caches a settled, expensive subtree while a sibling moves', () => {
    const uses = choose(comp([background(), mover()]), 10);
    expect(uses.map((u) => u.node)).toEqual(['bg']);
    expect(uses[0]?.box).toEqual({ l: 0, t: 0, r: 320, b: 180 });
    expect(uses[0]?.persistable).toBe(true);
  });

  it('caches the whole frame once nothing moves', () => {
    expect(choose(comp([background(), mover()]), 45).map((u) => u.node)).toEqual(['root']);
  });

  it('skips subtrees that are cheaper to draw than to copy, unless told to ignore cost', () => {
    // Big opaque solid fills take Skia's fastest blitters, faster than blending a layer image.
    const cheap = group({
      id: 'bands',
      children: [0, 1, 2].map((i) => rect({ x: 160, y: 30 + i * 60, width: 320, height: 50, fill: '#334155' })),
    });
    const ir = comp([cheap, mover()]);
    expect(choose(ir, 10)).toEqual([]);
    expect(choose(ir, 10, true).map((u) => u.node)).toEqual(['bands']);
  });

  it('caches many small shapes, whose per-op overhead beats one copy', () => {
    const dots = group({
      id: 'dots',
      children: Array.from({ length: 24 }, (_, i) =>
        ellipse({ x: 10 + (i % 8) * 20, y: 10 + Math.floor(i / 8) * 20, width: 8, height: 8, fill: '#ffffff' }),
      ),
    });
    expect(choose(comp([dots, mover()]), 10).map((u) => u.node)).toEqual(['dots']);
  });

  it('never caches a subtree whose blend mode reaches the backdrop', () => {
    const multiply = rect({ x: 100, y: 100, width: 40, height: 40, fill: '#ff0000', blend: 'multiply' });
    expect(choose(comp([background([multiply]), mover()]), 10).map((u) => u.node)).toEqual([]);
    const isolated = group({ opacity: 0.5, children: [multiply] });
    expect(choose(comp([background([isolated]), mover()]), 10).map((u) => u.node)).toEqual(['bg']);
  });

  it('marks layers of subtrees with TS expressions as not persistable', () => {
    const withExpr = group({
      id: 'card',
      children: [rect({ x: 160, y: 90, width: 320, height: 180, fill: () => GRADIENT as never })],
    });
    const uses = choose(comp([withExpr, mover()]), 10);
    expect(uses.map((u) => [u.node, u.persistable])).toEqual([['card', false]]);
  });

  it('checks isolation through nested layers', () => {
    const ops = evaluateFrame(
      comp([background([group({ opacity: 0.5, children: [rect({ fill: '#fff', blend: 'screen' })] })])]),
      0,
    ).ops;
    expect(isIsolated(ops, 0, ops.length)).toBe(true);
    const open = evaluateFrame(comp([background([rect({ fill: '#fff', blend: 'screen' })])]), 0).ops;
    expect(isIsolated(open, 0, open.length)).toBe(false);
  });
});

describe('layer cache and determinism', () => {
  const ir = comp([background(), mover()]);

  it('gives the same bytes in order, out of order, with and without room in the cache', async () => {
    const frames = [0, 5, 10, 29, 30, 31, 45, 59];
    const ordered = await createFrameRenderer(ir, { backend });
    const sequential = new Map<number, string>();
    for (let f = 0; f < 60; f++) {
      const hash = frameHash(ordered.render(f));
      if (frames.includes(f)) sequential.set(f, hash);
    }
    const stats = ordered.stats;
    ordered.dispose();
    expect(stats.cache?.hits).toBeGreaterThan(40);

    const tiny = await createFrameRenderer(ir, { backend, layerCache: { maxBytes: 1024 } });
    for (const f of [...frames].reverse()) expect(frameHash(tiny.render(f)), `frame ${f}`).toBe(sequential.get(f));
    expect(tiny.stats.cache?.oversized ?? 0).toBeGreaterThan(0);
    tiny.dispose();

    for (const f of frames) {
      const cold = await createFrameRenderer(ir, { backend });
      expect(frameHash(cold.render(f)), `cold frame ${f}`).toBe(sequential.get(f));
      cold.dispose();
    }
  });

  it('draws cached frames within antialiasing rounding of uncached ones', async () => {
    const cached = await createFrameRenderer(ir, { backend });
    const direct = await createFrameRenderer(ir, { backend, layerCache: false });
    const a = cached.render(45).slice();
    const b = direct.render(45);
    let max = 0;
    for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs((a[i] as number) - (b[i] as number)));
    expect(max).toBeLessThanOrEqual(2);
    cached.dispose();
    direct.dispose();
  });
});
