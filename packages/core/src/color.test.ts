import { describe, expect, it } from 'vitest';
import { mixColor, oklabToSrgb, parseColor, srgbToOklab } from './color.ts';

const close = (a: number[], b: number[], eps = 1e-3): void => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => {
    expect(Math.abs(v - (b[i] as number))).toBeLessThan(eps);
  });
};

describe('parseColor', () => {
  it.each([
    ['#f00', [1, 0, 0, 1]],
    ['#ff000080', [1, 0, 0, 128 / 255]],
    ['#0f08', [0, 1, 0, 136 / 255]],
    ['rgb(255, 128, 0)', [1, 128 / 255, 0, 1]],
    ['rgb(100% 0% 0% / 50%)', [1, 0, 0, 0.5]],
    ['rgba(0, 0, 255, 0.25)', [0, 0, 1, 0.25]],
    ['hsl(120 100% 50%)', [0, 1, 0, 1]],
    ['hsl(0, 100%, 50%, 0.5)', [1, 0, 0, 0.5]],
    ['rebeccapurple', [0x66 / 255, 0x33 / 255, 0x99 / 255, 1]],
    ['Transparent', [0, 0, 0, 0]],
    ['oklch(0.628 0.2577 29.23)', [1, 0, 0, 1]],
  ])('parses %s', (input, expected) => {
    close(parseColor(input), expected as number[], 2e-3);
  });

  it('accepts [r, g, b] and [r, g, b, a] arrays and clamps them', () => {
    expect(parseColor([0.5, 1.2, -1])).toEqual([0.5, 1, 0, 1]);
    expect(parseColor([0, 0, 0, 0.5])).toEqual([0, 0, 0, 0.5]);
  });

  it.each(['#ggg', '#12345', 'rgb(1,2)', 'nonsense', 'lab(1 2 3)', 42, [1, 2], null])('rejects %s', (input) => {
    expect(() => parseColor(input)).toThrowError(expect.objectContaining({ code: 'OMNI_CORE_BAD_COLOR' }));
  });
});

describe('OKLab', () => {
  it('round-trips sRGB', () => {
    for (const c of [
      [0, 0, 0],
      [1, 1, 1],
      [1, 0, 0],
      [0.2, 0.5, 0.8],
    ]) {
      const [l, a, b] = srgbToOklab(c[0] as number, c[1] as number, c[2] as number);
      close(oklabToSrgb(l, a, b), c, 1e-6);
    }
  });
});

describe('mixColor', () => {
  const red = parseColor('#ff0000');
  const blue = parseColor('#0000ff');
  it('returns the endpoints exactly', () => {
    expect(mixColor(red, blue, 0)).toBe(red);
    expect(mixColor(red, blue, 1)).toBe(blue);
  });

  it('mixes in OKLab, so the middle of red and blue is not muddy', () => {
    const mid = mixColor(red, blue, 0.5);
    expect(mid[0]).toBeGreaterThan(0.5);
    expect(mid[2]).toBeGreaterThan(0.6);
  });

  it('fades from transparent without darkening (premultiplied)', () => {
    const half = mixColor([0, 0, 0, 0], red, 0.5);
    close(half, [1, 0, 0, 0.5], 1e-9);
  });

  it('clamps when a spring overshoots', () => {
    const over = mixColor(red, blue, 1.5);
    for (const v of over) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});
