import { describe, expect, it } from 'vitest';
import {
  arcToCubics,
  contourArea,
  contourBounds,
  cubicAt,
  formatContours,
  parsePath,
  segLength,
  splitCubic,
  transformContours,
} from './data.ts';

const CIRCLE = 'M 0 50 A 50 50 0 1 1 100 50 A 50 50 0 1 1 0 50 Z';

describe('parsePath', () => {
  it('reads absolute, relative and implicit commands into cubic contours', () => {
    const [c, ...rest] = parsePath('M10 10 l10 0 0 10 h-10 z');
    expect(rest).toEqual([]);
    expect(c?.closed).toBe(true);
    expect(c?.segs).toHaveLength(4);
    expect(c?.segs[0]?.slice(0, 2)).toEqual([10, 10]);
    expect(c?.segs[1]?.slice(6)).toEqual([20, 20]);
    expect(c?.segs[3]?.slice(6)).toEqual([10, 10]);
  });

  it('starts a new subpath at the last start point after Z', () => {
    const contours = parsePath('M0 0 L10 0 L10 10 Z L20 20');
    expect(contours).toHaveLength(2);
    expect(contours[1]?.segs[0]?.slice(0, 2)).toEqual([0, 0]);
  });

  it('converts arcs to cubics that stay on the circle', () => {
    const contours = parsePath(CIRCLE);
    expect(contours).toHaveLength(1);
    expect(contours[0]?.segs).toHaveLength(4);
    for (const s of contours[0]?.segs ?? []) {
      for (let i = 0; i <= 8; i++) {
        const [x, y] = cubicAt(s, i / 8);
        expect(Math.abs(Math.hypot(x - 50, y - 50) - 50)).toBeLessThan(0.02);
      }
    }
    const b = contourBounds(contours);
    expect(b?.map((v) => Math.round(v * 100) / 100)).toEqual([0, 0, 100, 100]);
  });

  it('reads packed arc flags and numbers without separators', () => {
    const packed = parsePath('M0 0a5 5 0 0010 0');
    const spaced = parsePath('M0 0 a5 5 0 0 0 10 0');
    expect(packed).toEqual(spaced);
    expect(parsePath('M1-2L.5.5')[0]?.segs[0]?.slice(6)).toEqual([0.5, 0.5]);
  });

  it('turns quadratics and smooth curves into the same cubics SVG implies', () => {
    const smooth = parsePath('M0 0 C 0 10 10 10 10 0 S 20 -10 20 0');
    const second = smooth[0]?.segs[1] as number[];
    expect(second.slice(2, 4)).toEqual([10, -10]);
    const t = parsePath('M0 0 Q 5 10 10 0 T 20 0')[0]?.segs[1] as number[];
    expect(t[3]).toBeCloseTo((-10 * 2) / 3, 9);
  });

  it('reports positioned errors', () => {
    for (const bad of ['L 10 10', 'M 10', 'M 0 0 X 1', 'M 0 0 L 1 a', 'M 0 0 A 1 1 0 2 0 5 5']) {
      expect(() => parsePath(bad), bad).toThrowError(/Path data/);
    }
    try {
      parsePath('M 0 0 L 1');
    } catch (error) {
      expect((error as { code?: string }).code).toBe('OMNI_VECTOR_BAD_PATH');
    }
    expect(parsePath('')).toEqual([]);
  });
});

describe('geometry', () => {
  it('measures arc length, splits cubics and computes signed areas', () => {
    const [c] = parsePath('M0 0 L30 40');
    expect(segLength(c?.segs[0] as never)).toBeCloseTo(50, 6);
    const [a, b] = splitCubic(parsePath(CIRCLE)[0]?.segs[0] as never, 0.5);
    expect(a[6]).toBeCloseTo(b[0], 12);
    expect(Math.abs(contourArea(parsePath(CIRCLE)[0] as never)) / (Math.PI * 2500)).toBeGreaterThan(0.99);
    expect(contourArea(parsePath('M0 0 L10 0 L10 10 L0 10 Z')[0] as never)).toBe(100);
    expect(contourArea(parsePath('M0 0 L0 10 L10 10 L10 0 Z')[0] as never)).toBe(-100);
  });

  it('transforms and serializes', () => {
    const moved = transformContours(parsePath('M0 0 L10 0 L10 10 Z'), [2, 0, 0, 2, 5, 5]);
    expect(formatContours(moved)).toBe(
      'M5 5C11.667 5 18.333 5 25 5C25 11.667 25 18.333 25 25C18.333 18.333 11.667 11.667 5 5Z',
    );
    expect(arcToCubics(0, 0, 1, 1, 0, false, true, 0, 0)).toEqual([]);
  });
});
