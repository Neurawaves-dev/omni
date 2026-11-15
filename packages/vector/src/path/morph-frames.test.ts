/**
 * Morph endpoints at frame level: a path whose `d` is keyframed (or tweened)
 * between two source paths draws, at progress 0 and 1 and while it holds,
 * exactly the bytes of a static path with that source data. Between the
 * endpoints it draws something else.
 */
import { keyframes, path, tween } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { renderFrame, scene } from '../../test/helpers.ts';
import { pathBool } from '../api.ts';

const SQUARE = 'M 20 15 L 140 15 L 140 75 L 20 75 Z';
const RING = 'M 80 10 A 35 35 0 1 1 79.99 10 Z M 80 30 A 15 15 0 1 0 80.01 30 Z';
const STAR = 'M 80 5 L 92 35 L 125 38 L 100 58 L 108 88 L 80 72 L 52 88 L 60 58 L 35 38 L 68 35 Z';
const TWO = 'M 10 10 L 60 10 L 60 60 Z M 100 30 C 120 10, 150 40, 130 70 L 100 70 Z';
const OPEN = 'M 10 80 C 50 10, 110 10, 150 80';

const style = { fill: '#ffd060', stroke: '#203060', strokeWidth: 3, fillRule: 'evenodd' as const };
const PAIRS: [string, string, string][] = [
  ['square to star', SQUARE, STAR],
  ['ring (two contours) to star (one)', RING, STAR],
  ['one contour to two', STAR, TWO],
  ['open curve to closed square', OPEN, SQUARE],
];

// 10 fps: frame 0 is t = 0, frame 10 is t = 1 (progress 1), frame 15 holds the end.
const hashOf = async (d: unknown, frame: number) =>
  (await renderFrame(scene([path({ id: 'p', d: d as string, ...style })]), frame)).hash;

describe('morph endpoints at frame level', () => {
  it.each(PAIRS)('%s: keyframes draw the source paths byte for byte at 0 and 1', async (_name, a, b) => {
    const animated = keyframes([
      [0, a],
      [1, b, 'cubic-in-out'],
    ]);
    const staticA = await hashOf(a, 0);
    const staticB = await hashOf(b, 0);
    expect(await hashOf(animated, 0)).toBe(staticA);
    expect(await hashOf(animated, 10)).toBe(staticB);
    expect(await hashOf(animated, 15)).toBe(staticB);
    const mid = await hashOf(animated, 5);
    expect(mid).not.toBe(staticA);
    expect(mid).not.toBe(staticB);
  });

  it('a tween gives the same endpoints, and so do morphing operands of a path boolean', async () => {
    const t = tween(SQUARE, STAR, { start: 0, duration: 1, easing: 'linear' });
    expect(await hashOf(t, 0)).toBe(await hashOf(SQUARE, 0));
    expect(await hashOf(t, 10)).toBe(await hashOf(STAR, 0));
    const cut = 'M 60 0 L 100 0 L 100 90 L 60 90 Z';
    const bool = (a: unknown) =>
      scene([pathBool({ id: 'b', a: a as string, b: cut, op: 'difference', fill: '#40c070' })]);
    const morphing = keyframes([
      [0, SQUARE],
      [1, RING],
    ]);
    expect((await renderFrame(bool(morphing), 0)).hash).toBe((await renderFrame(bool(SQUARE), 0)).hash);
    expect((await renderFrame(bool(morphing), 10)).hash).toBe((await renderFrame(bool(RING), 0)).hash);
  });
});
