import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkProperty } from '../../../core/test/property.ts';
import { contourArea, contourBounds, parsePath } from './data.ts';
import { morph, morphPaths } from './morph.ts';

const SQUARE = 'M 0 0 L 100 0 L 100 100 L 0 100 Z';
const CIRCLE = 'M 0 50 A 50 50 0 1 1 100 50 A 50 50 0 1 1 0 50 Z';
const STAR = 'M 50 0 L 61 35 L 98 35 L 68 57 L 79 91 L 50 70 L 21 91 L 32 57 L 2 35 L 39 35 Z';

describe('morph', () => {
  it('returns the source strings at progress 0 and 1', () => {
    const m = morph(SQUARE, CIRCLE);
    expect(m(0)).toBe(SQUARE);
    expect(m(1)).toBe(CIRCLE);
    expect(m(-3)).toBe(SQUARE);
    expect(m(4)).toBe(CIRCLE);
    expect(m(Number.NaN)).toBe(SQUARE);
    expect(m.from).toBe(SQUARE);
    expect(m.contours).toBe(1);
  });

  it('keeps the shape between a square and a circle inside both, with a growing roundness', () => {
    const half = parsePath(morph(SQUARE, CIRCLE)(0.5));
    expect(half).toHaveLength(1);
    const b = contourBounds(half) as number[];
    expect(b[0]).toBeGreaterThanOrEqual(-0.5);
    expect(b[2]).toBeLessThanOrEqual(100.5);
    const areas = [0.1, 0.5, 0.9].map((u) => Math.abs(contourArea(parsePath(morph(SQUARE, CIRCLE)(u))[0] as never)));
    expect(areas[0]).toBeGreaterThan(areas[1] as number);
    expect(areas[1]).toBeGreaterThan(areas[2] as number);
  });

  it('rotates the start point to minimize the distance: the same square from another corner stays put', () => {
    const rotated = 'M 100 100 L 0 100 L 0 0 L 100 0 Z';
    const mid = parsePath(morph(SQUARE, rotated)(0.5));
    expect(Math.abs(contourArea(mid[0] as never))).toBeCloseTo(10000, 3);
    expect(contourBounds(mid)?.map(Math.round)).toEqual([0, 0, 100, 100]);
  });

  it('reverses a contour that runs the other way when that is closer', () => {
    const reversed = 'M 0 0 L 0 100 L 100 100 L 100 0 Z';
    const mid = parsePath(morph(SQUARE, reversed)(0.5));
    expect(Math.abs(contourArea(mid[0] as never))).toBeCloseTo(10000, 3);
  });

  it('splits one contour into two and merges two into one', () => {
    const two = `${'M 0 0 L 40 0 L 40 40 L 0 40 Z'} ${'M 60 60 L 100 60 L 100 100 L 60 100 Z'}`;
    const split = morph(SQUARE, two);
    expect(split.contours).toBe(2);
    expect(parsePath(split(0.5))).toHaveLength(2);
    const merge = morph(two, SQUARE);
    expect(parsePath(merge(0.25))).toHaveLength(2);
    // The surplus contour collapses onto a point at the end, so near 1 it has almost no area.
    const nearEnd = parsePath(merge(0.99));
    const areas = nearEnd.map((c) => Math.abs(contourArea(c)));
    expect(Math.min(...areas)).toBeLessThan(5);
  });

  it('grows a shape out of nothing and shrinks one to nothing', () => {
    const grow = parsePath(morph('', STAR)(0.5));
    expect(grow).toHaveLength(1);
    expect(Math.abs(contourArea(grow[0] as never))).toBeGreaterThan(0);
    expect(morph('', '')(0.5)).toBe('');
  });

  it('matches contours by position, so each piece goes to its neighbor', () => {
    const left = 'M 0 0 L 10 0 L 10 10 L 0 10 Z';
    const right = 'M 90 0 L 100 0 L 100 10 L 90 10 Z';
    const a = `${left} ${right}`;
    const b = `${'M 0 0 L 20 0 L 20 20 L 0 20 Z'} ${'M 80 0 L 100 0 L 100 20 L 80 20 Z'}`;
    const mid = parsePath(morph(a, b)(0.5));
    const centers = mid.map((c) => {
      const bounds = contourBounds([c]) as number[];
      return (bounds[0] as number) + ((bounds[2] as number) - (bounds[0] as number)) / 2;
    });
    expect(centers[0]).toBeLessThan(15);
    expect(centers[1]).toBeGreaterThan(85);
  });

  it('throws OMNI_VECTOR_BAD_PATH for unparsable data', () => {
    expect(() => morph('M 0 0 L', SQUARE)).toThrowError(/Path data/);
  });

  it('is a pure function of its inputs', () => {
    expect(morphPaths(STAR, CIRCLE, 0.37)).toBe(morphPaths(STAR, CIRCLE, 0.37));
    expect(morph(STAR, CIRCLE, { segments: 24 })(0.4)).not.toBe(morph(STAR, CIRCLE)(0.4));
  });
});

const point = fc.record({ x: fc.integer({ min: -200, max: 200 }), y: fc.integer({ min: -200, max: 200 }) });
const polygon = fc
  .array(point, { minLength: 3, maxLength: 9 })
  .map((pts) => `M ${pts.map((p) => `${p.x} ${p.y}`).join(' L ')} Z`);
const shape = fc.array(polygon, { minLength: 1, maxLength: 3 }).map((parts) => parts.join(' '));

describe('morph properties', () => {
  it('endpoints are exact and in-between paths parse with finite numbers and a fixed contour count', () => {
    checkProperty(
      fc.property(shape, shape, fc.double({ min: 0.001, max: 0.999, noNaN: true }), (a, b, u) => {
        const m = morph(a, b);
        expect(m(0)).toBe(a);
        expect(m(1)).toBe(b);
        const mid = m(u);
        expect(mid).not.toMatch(/NaN|Infinity/);
        const parsed = parsePath(mid);
        expect(parsed).toHaveLength(m.contours);
        const bounds = contourBounds(parsed) as number[];
        // Control points are convex blends of the sources' control points, so bounds stay near both shapes.
        expect(bounds.every(Number.isFinite)).toBe(true);
        expect(Math.min(bounds[0] as number, bounds[1] as number)).toBeGreaterThan(-300);
        expect(Math.max(bounds[2] as number, bounds[3] as number)).toBeLessThan(300);
        expect(morph(a, b)(u)).toBe(mid);
      }),
    );
  });
});
