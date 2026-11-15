/**
 * Layout is pure and deterministic: it runs under the purity guard, equal
 * inputs give equal frames in any order and from fresh prepares, and the
 * cache solves a static layout once.
 */
import { composition, evaluate, group, prepare, rect, tween } from '@omni/core';
import { withPurityGuard } from '@omni/core/test-utils';
import { text, textReady } from '@omni/text';
import { beforeAll, describe, expect, it } from 'vitest';
import { column, layoutIssues, layoutReport, PreparedModel, stack } from './index.ts';

beforeAll(async () => {
  await textReady();
});

const ir = composition({
  id: 'purity',
  width: 1280,
  height: 720,
  fps: 30,
  duration: 2,
  root: group({
    id: 'root',
    children: [
      column({
        id: 'card',
        gap: 16,
        padding: 24,
        fill: '#1e293b',
        radius: 16,
        layout: {
          inside: { to: 'safe' },
          alignX: { to: 'safe', edge: 'left' },
          alignY: { to: 'safe', edge: 'top' },
          avoid: 20,
        },
        children: [
          text({ id: 'title', text: 'Relations, not pixels', style: 'title', fill: '#fff' }),
          text({
            id: 'body',
            text: 'Every box here is placed by a relation or a container.',
            style: 'body',
            fill: '#cbd5e1',
            width: 420,
          }),
        ],
      }),
      stack({
        id: 'chip',
        padding: [8, 16, 8, 16],
        fill: '#f59e0b',
        radius: 999,
        layout: { rightOf: { to: 'card', margin: 40 }, alignY: { to: 'card', edge: 'top' }, avoid: 20, safe: true },
        children: [text({ id: 'chip-text', text: 'live', style: 'label', fill: '#111' })],
      }),
      rect({
        id: 'mover',
        width: tween(100, 400, { duration: 2 }),
        height: 60,
        fill: '#38bdf8',
        layout: { below: { to: 'card', margin: 30 }, alignX: { to: 'card', edge: 'left' }, avoid: true },
      }),
    ],
  }),
});

describe('layout purity and caching', () => {
  it('evaluates and reports under the purity guard, the same in any order and from a fresh prepare', () => {
    const frames = [0, 59, 17, 30, 0, 45];
    const a = withPurityGuard(() => frames.map((f) => evaluate(ir, f / 30)));
    const p = prepare(ir);
    const b = withPurityGuard(() => [...frames].reverse().map((f) => p.evaluate(f / 30))).reverse();
    expect(b).toEqual(a);
    const reports = withPurityGuard(() => frames.map((f) => layoutReport(ir, f)));
    expect(reports.map((r) => r?.boxes)).toEqual(withPurityGuard(() => frames.map((f) => layoutReport(ir, f)?.boxes)));
  });

  it('solves a static layout once and an animated one per distinct input', () => {
    const p = prepare(ir);
    const layout = p.plan.layout as PreparedModel;
    expect(layout).toBeInstanceOf(PreparedModel);
    for (let f = 0; f < 60; f++) p.evaluateFrame(f);
    // The mover's width tween changes every frame up to its end; after that (none here) frames would hit.
    expect(layout.misses).toBe(60);
    p.evaluateFrame(10);
    expect(layout.hits).toBe(1);
    const still = composition({
      id: 'still',
      width: 640,
      height: 360,
      fps: 30,
      duration: 2,
      children: [rect({ id: 'a', layout: { centerIn: 'safe' } })],
    });
    const q = prepare(still);
    for (let f = 0; f < 60; f++) q.evaluateFrame(f);
    expect((q.plan.layout as PreparedModel).misses).toBe(1);
    expect((q.plan.layout as PreparedModel).hits).toBe(59);
  });

  it('reports no issues for a clean layout, across frames', () => {
    expect(layoutIssues(ir, [0, 30, 59])).toEqual([]);
    expect(layoutReport(ir, 0)?.boxes.chip?.x).toBeGreaterThan((layoutReport(ir, 0)?.boxes.card?.x ?? 0) + 40);
  });

  it('leaves compositions without layout alone', () => {
    const plain = composition({ id: 'plain', width: 10, height: 10, fps: 1, duration: 1, children: [rect({ x: 3 })] });
    expect(prepare(plain).plan.layout).toBeNull();
    expect(layoutReport(plain, 0)).toBeNull();
  });
});
