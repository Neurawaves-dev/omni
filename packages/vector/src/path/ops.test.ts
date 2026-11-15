import { keyframes } from '@omni/core';
import { loadCanvasKit } from '@omni/render';
import { beforeAll, describe, expect, it } from 'vitest';
import { pixel, renderFrame, scene } from '../../test/helpers.ts';
import { pathBool } from '../api.ts';
import { contourArea, contourBounds, parsePath } from './data.ts';
import { PATH_OPS, pathOp } from './ops.ts';

const A = 'M 0 0 H 20 V 20 H 0 Z';
const B = 'M 10 10 H 30 V 30 H 10 Z';
const area = (d: string) => parsePath(d).reduce((sum, c) => sum + Math.abs(contourArea(c)), 0);

beforeAll(async () => {
  await loadCanvasKit();
});

describe('path booleans', () => {
  it('computes union, intersection, difference, xor and reverse difference', () => {
    expect(area(pathOp('union', A, B))).toBeCloseTo(400 + 400 - 100, 3);
    expect(area(pathOp('intersect', A, B))).toBeCloseTo(100, 3);
    expect(area(pathOp('difference', A, B))).toBeCloseTo(300, 3);
    expect(area(pathOp('reverse-difference', A, B))).toBeCloseTo(300, 3);
    expect(area(pathOp('xor', A, B))).toBeCloseTo(600, 3);
    expect(contourBounds(parsePath(pathOp('union', A, B)))).toEqual([0, 0, 30, 30]);
    expect(PATH_OPS).toHaveLength(5);
  });

  it('is repeatable and reports bad paths', () => {
    expect(pathOp('union', A, B)).toBe(pathOp('union', A, B));
    expect(() => pathOp('union', A, 'not a path')).toThrowError(/second path/);
  });

  it('draws a path.bool node, animates its operands and handles an empty operand', async () => {
    const node = (props: object) => scene([pathBool({ id: 'b', fill: '#ffffff', ...props } as never)], {}, [40, 40]);
    const diff = await renderFrame(node({ a: A, b: B, op: 'difference' }));
    expect(pixel(diff, 5, 5)[3]).toBe(255);
    expect(pixel(diff, 15, 15)[3]).toBe(0);
    expect(pixel(diff, 25, 25)[3]).toBe(0);
    const both = await renderFrame(node({ a: A, b: B, op: 'intersect' }));
    expect(pixel(both, 15, 15)[3]).toBe(255);
    expect(pixel(both, 5, 5)[3]).toBe(0);
    expect((await renderFrame(node({ a: A, b: '', op: 'union' }))).hash).toBe(
      (await renderFrame(scene([pathBool({ id: 'b', fill: '#ffffff', a: A, b: A, op: 'union' })], {}, [40, 40]))).hash,
    );
    expect(pixel(await renderFrame(node({ a: '', b: B, op: 'difference' })), 15, 15)[3]).toBe(0);
    const moving = scene(
      [
        pathBool({
          id: 'b',
          fill: '#ffffff',
          a: A,
          b: keyframes([
            [0, 'M 20 20 H 40 V 40 H 20 Z'],
            [1, B],
          ]),
          op: 'difference',
        }),
      ],
      {},
      [40, 40],
    );
    const early = await renderFrame(moving, 0);
    const late = await renderFrame(moving, 10);
    expect(pixel(early, 15, 15)[3]).toBe(255);
    expect(pixel(late, 15, 15)[3]).toBe(0);
  });
});
